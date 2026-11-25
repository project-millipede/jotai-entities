import { mergeEntityRecord } from '../../merge-v2';
import {
  getValueAtPath,
  overlayRelations,
  removeValueAtPath,
  splitEntityRecord
} from './entity-store';
import { assertDeclaredLists, assertIngestPayload } from './input-rules';
import { applyNormalizedRelationOps } from './relation-store';
import {
  declaredListRelationPaths,
  type RelationResolver
} from './schema-relations';
import type { EntityLists, EntityWrite, GraphStore } from './store-port';
import type {
  AdapterOptions,
  DeleteEntityPatch,
  EntityMergePatch,
  EntityRecord,
  IngestPayload,
  RelationOpsPatch
} from './types';
import { RELATION_OP_KIND } from './types';
import {
  areStringArraysEqual,
  dedupeStringArray,
  isStringArray
} from '../../utils/string-array';
import { isArray, isPlainObject, isRecord } from '../../utils/guards';
import { stringKeysOf } from '../../utils/type-utils';

const isEntityRecord = (value: unknown): value is EntityRecord => {
  return isPlainObject(value);
};

const areEntityValuesEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (isArray(left) && isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }

    for (let index = 0; index < left.length; index += 1) {
      if (!areEntityValuesEqual(left[index], right[index])) {
        return false;
      }
    }

    return true;
  }

  if (isPlainObject(left) && isPlainObject(right)) {
    const leftRecord: Record<string, unknown> = left;
    const rightRecord: Record<string, unknown> = right;
    const leftKeys = stringKeysOf(leftRecord);
    const rightKeys = stringKeysOf(rightRecord);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }

    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) {
        return false;
      }

      if (!areEntityValuesEqual(leftRecord[key], rightRecord[key])) {
        return false;
      }
    }

    return true;
  }

  return false;
};

const prependUniqueIds = (
  existingIds: readonly string[],
  headIds: readonly string[]
): string[] => {
  const normalizedHeadIds = dedupeStringArray(headIds);
  const normalizedHeadIdSet = new Set(normalizedHeadIds);
  const retainedIds = existingIds.filter(id => !normalizedHeadIdSet.has(id));
  return [...normalizedHeadIds, ...retainedIds];
};

const resolveRelationIdsAfterPatch = (
  existingRelationIds: readonly string[],
  patch: RelationOpsPatch
): string[] => {
  if ('ids' in patch) {
    const normalizedIds = dedupeStringArray(patch.ids);

    switch (patch.kind) {
      case RELATION_OP_KIND.APPEND:
        return applyNormalizedRelationOps(existingRelationIds, {
          add: normalizedIds
        });
      case RELATION_OP_KIND.PREPEND:
        return prependUniqueIds(existingRelationIds, normalizedIds);
      case RELATION_OP_KIND.REMOVE:
        return applyNormalizedRelationOps(existingRelationIds, {
          remove: normalizedIds
        });
      case RELATION_OP_KIND.REPLACE:
        return normalizedIds;
      default:
        return existingRelationIds.slice();
    }
  }

  return applyNormalizedRelationOps(existingRelationIds, {
    add: patch.add,
    remove: patch.remove
  });
};

/**
 * What the write rules work with.
 *
 * 1. `store`: where the data is kept, reached through the store port only.
 * 2. `relationResolver`: what the bound schema declares as relations.
 * 3. `options`: the caller's adapter options, such as `onDeleteCascade`.
 *
 * @example
 * const context: GraphWriteContext = {
 *   store: createJotaiGraphStore(jotaiStore, registry),
 *   relationResolver: createRelationResolver([postSchema]),
 *   options: undefined
 * };
 */
export type GraphWriteContext = {
  store: GraphStore;
  relationResolver: RelationResolver;
  options: AdapterOptions | undefined;
};

/**
 * What the store holds for one entity: its own fields, and its lists.
 */
type StoredEntity = {
  fields: EntityRecord;
  lists: EntityLists;
};

/** The lists of an entity that has none. Shared and never written to. */
const NO_LISTS: EntityLists = new Map<string, string[]>();

/**
 * Reads what is stored for one entity.
 *
 * @param store - The store port to read from.
 * @param bucketKey - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The stored fields and lists, or `undefined` when the entity is
 *   not stored.
 *
 * @example
 * readStoredEntity(store, 'posts', 'p1');
 * // => { fields: { id: 'p1', title: 'Post 1' },
 * //      lists: Map { 'comments' => ['c1'] } }
 * readStoredEntity(store, 'posts', 'missing');
 * // => undefined
 */
const readStoredEntity = (
  store: GraphStore,
  bucketKey: string,
  id: string
): StoredEntity | undefined => {
  const fields = store.readEntity(bucketKey, id);
  if (fields === undefined) {
    return undefined;
  }

  return {
    fields,
    lists: store.readEntityLists(bucketKey, id) ?? NO_LISTS
  };
};

/**
 * What a write starts from: the stored entity, or `{ id }` without lists for
 * an entity that is not stored yet.
 *
 * @param stored - What the store holds for the entity, if anything.
 * @param id - The id of the entity.
 * @returns The stored slices, or the slices of a new entity.
 */
const startingSlices = (
  stored: StoredEntity | undefined,
  id: string
): StoredEntity => {
  return stored ?? { fields: { id }, lists: NO_LISTS };
};

/**
 * What has to be stored for an entity to hold a given record.
 *
 * 1. `changed`: whether a slice differs from what the entity started from.
 * 2. `write`: what to hand to the store, or `undefined` when nothing has to
 *    be stored.
 */
type PlannedEntityWrite = {
  changed: boolean;
  write: EntityWrite | undefined;
};

/**
 * Works out what has to be stored for an entity to hold a whole record, and
 * leaves alone every slice that did not change.
 *
 * 1. The record is taken apart into its fields and its lists
 *    (`splitEntityRecord`). This is the one place where a write that carries
 *    both is split.
 * 2. Fields equal to the stored ones, compared in depth, are planned with
 *    the stored reference. So is every list whose ids are equal. The store
 *    replaces nothing it gets the same reference for, so nobody reading an
 *    unchanged slice is notified.
 * 3. Nothing is planned at all when no slice changed, unless the entity is
 *    new: a new entity is always created.
 * 4. Nothing is stored here. The caller hands the planned write to the
 *    store, together with those of other entities of the same bucket where
 *    there are any.
 *
 * @param id - The id of the entity.
 * @param stored - What the store holds for the entity, if anything.
 * @param record - The whole record the entity should have.
 * @param declaredPaths - The list-relation paths the schema declares for the
 *   entity's bucket.
 * @returns Whether a slice changed, and the write to hand to the store.
 *   `changed` is `false` when every slice equals what the entity started
 *   from (see `startingSlices`), also when the entity is new.
 *
 * @example
 * // stored: fields { id: 'p1', title: 'Post 1' }, lists { comments: ['c1'] }
 * planEntityWrite(
 *   'p1', stored,
 *   { id: 'p1', title: 'New', comments: ['c1'] },
 *   ['comments']
 * );
 * // => { changed: true, write: { id: 'p1', fields: <new>, lists: <stored array> } }
 * //    Readers of the list will not be notified.
 *
 * planEntityWrite(
 *   'p1', stored,
 *   { id: 'p1', title: 'Post 1', comments: ['c1'] },
 *   ['comments']
 * );
 * // => { changed: false, write: undefined }
 */
const planEntityWrite = (
  id: string,
  stored: StoredEntity | undefined,
  record: EntityRecord,
  declaredPaths: readonly string[]
): PlannedEntityWrite => {
  const start = startingSlices(stored, id);
  const next = splitEntityRecord(record, declaredPaths);

  const fields = areEntityValuesEqual(start.fields, next.fields)
    ? start.fields
    : next.fields;

  const lists = new Map<string, string[]>();
  let listsChanged = start.lists.size !== next.lists.size;

  for (const [relationPath, ids] of next.lists) {
    const startIds = start.lists.get(relationPath);

    if (startIds !== undefined && areStringArraysEqual(startIds, ids)) {
      // Unchanged: plan the stored array, not the equal new one.
      lists.set(relationPath, startIds);
      continue;
    }

    lists.set(relationPath, ids);
    listsChanged = true;
  }

  const changed = !Object.is(fields, start.fields) || listsChanged;

  return {
    changed,
    write: changed || stored === undefined ? { id, fields, lists } : undefined
  };
};

/**
 * Stores a normalized payload: every entity of every bucket, then the result.
 *
 * 1. The payload is checked against the input rules first
 *    (`assertIngestPayload`). A payload that breaks one throws and stores
 *    nothing.
 * 2. An entity is merged into the stored one, and the payload wins: a field
 *    it holds replaces the stored value, a list of ids included, and a field
 *    it leaves out is kept. This is the merge `crud` applies, and the one
 *    `normalize` applies to copies inside one input.
 * 3. The merged entity is stored as its slices: its fields, and one list of
 *    ids per list relation the schema declares (`planEntityWrite`). A
 *    slice equal to the stored one, compared by content, keeps its
 *    reference, so nobody reading it is notified. An entity whose merge
 *    changes nothing is not written at all.
 * 4. All entities of one bucket are stored in one write. A reader of a
 *    whole entity is notified once, also when fields and lists both change,
 *    and a reader of the bucket's order is notified once, however many
 *    entities are new.
 * 5. An entity that is not stored yet is created, and joins the end of its
 *    bucket's order.
 * 6. A bucket, or an entity, that is not a plain object is skipped.
 * 7. The payload's `result` is stored last, also when it is `undefined`. A
 *    result equal to the stored one, compared in depth, is not written, so
 *    nobody reading the result is notified. When `entities` is not an
 *    object, nothing is stored, the result included.
 *
 * @param context - The store port, the schema's relations and the options.
 * @param payload - The normalized payload: `entities` by bucket key and id,
 *   and the `result`.
 * @returns Nothing.
 * @throws {TypeError} When the payload breaks an input rule.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1'] }
 * ingestNormalizedPayload(context, {
 *   entities: {
 *     posts: {
 *       p1: { id: 'p1', title: 'Post 1', comments: ['c1'] },
 *       p2: { id: 'p2', title: 'Post 2', comments: [] }
 *     }
 *   },
 *   result: ['p1', 'p2']
 * });
 * // posts/p1: equal to the stored entity, not written, nobody is notified
 * // posts/p2: created with fields { id: 'p2', title: 'Post 2' } and the
 * //           empty list 'comments'; the order of 'posts' is ['p1', 'p2']
 * // result:   ['p1', 'p2']
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1', 'c2'] }
 * ingestNormalizedPayload(context, {
 *   entities: { posts: { p1: { id: 'p1', comments: ['c3'] } } },
 *   result: undefined
 * });
 * // posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c3'] }
 * // The title is kept; the list is replaced, not joined. Only the list
 * // 'comments' was written: the fields kept their reference.
 * // result:   undefined
 */
export const ingestNormalizedPayload = (
  context: GraphWriteContext,
  payload: IngestPayload
): void => {
  const { store, relationResolver } = context;
  const buckets = payload.entities;
  if (!isRecord(buckets)) {
    return;
  }

  // Checked as a whole before the first write: a payload that breaks an input
  // rule stores nothing.
  assertIngestPayload(relationResolver, buckets);

  for (const bucketKey of stringKeysOf(buckets)) {
    const bucket = buckets[bucketKey];
    if (!isRecord(bucket)) {
      continue;
    }

    // Read once per bucket: the same declaration applies to all its entities.
    const declaredPaths = declaredListRelationPaths(relationResolver, bucketKey);

    // Collected and stored in one call: the bucket changes once, however
    // many of its entities are new.
    const writes: EntityWrite[] = [];

    for (const id of stringKeysOf(bucket)) {
      const candidate = bucket[id];
      if (!isEntityRecord(candidate)) {
        continue;
      }

      const stored = readStoredEntity(store, bucketKey, id);
      const start = startingSlices(stored, id);
      const existingEntity = overlayRelations(start.fields, [...start.lists]);
      const mergedEntity = mergeEntityRecord(existingEntity, candidate);
      const { write } = planEntityWrite(id, stored, mergedEntity, declaredPaths);

      if (write) {
        writes.push(write);
      }
    }

    if (writes.length > 0) {
      store.writeEntities(bucketKey, writes);
    }
  }

  // The result is a slice like any other: an equal one keeps its reference.
  if (!areEntityValuesEqual(store.readResult(), payload.result)) {
    store.writeResult(payload.result);
  }
};

/**
 * Merges a partial record into one entity and stores the outcome.
 *
 * 1. The returned boolean is the one answer to "did this write change what
 *    is stored?". The runtime builds its mutation event from it and does
 *    not read the entity before and after the write.
 * 2. The merged entity is stored as its slices: its fields, and one list of
 *    ids per list relation (`planEntityWrite`). A slice equal to the
 *    stored one, compared by content, keeps its reference. So a partial
 *    whose values are already stored, a list with the same ids included,
 *    writes nothing and notifies nobody.
 * 3. The merged record is checked before anything is written
 *    (`assertDeclaredLists`). A record that breaks the rule throws and leaves
 *    the store as it was, also when the entity would have been new.
 * 4. An entity that is not stored yet starts as `{ id }`: the partial is
 *    merged into that record, and once the check has passed the entity is
 *    created with it. The creation alone does not count as a change: a
 *    partial that adds nothing to `{ id }` gives `false`, and the entity
 *    exists afterwards.
 * 5. The merge itself is `mergeEntityRecord`, with the `options` of the
 *    patch. It works on the whole record: the stored fields joined with the
 *    stored lists.
 * 6. The bucket key and the id of the patch are not checked here. The entry
 *    points check them before they call this (`AssertEntityRefFn`).
 *
 * @param context - The store port, the schema's relations and the options.
 * @param patch - The bucket key and id of the entity, the partial record to
 *   merge in, and optional merge options.
 * @returns `true` when a slice of the entity changed, `false` when every
 *   value of the partial was already stored.
 * @throws {TypeError} When a declared list relation of the merged record is
 *   not a list of string ids.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1'] }
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1' }
 * });
 * // => false, nothing is written
 *
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1', comments: ['c1'] }
 * });
 * // => false as well: the list is a new array, but its ids are the stored
 * //    ones
 *
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'New' }
 * });
 * // => true, posts/p1 = { id: 'p1', title: 'New', comments: ['c1'] }
 * //    The fields are replaced; the list 'comments' keeps its array.
 *
 * @example
 * // posts/p9 is not stored.
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p9',
 *   partial: { id: 'p9' }
 * });
 * // => false, and posts/p9 = { id: 'p9' } exists now
 */
export const applyEntityMergePatch = (
  context: GraphWriteContext,
  patch: EntityMergePatch
): boolean => {
  const { store, relationResolver } = context;
  const declaredPaths = declaredListRelationPaths(
    relationResolver,
    patch.bucketKey
  );

  // Merged and checked before the first write: a record that breaks an input
  // rule leaves nothing behind, not even a new entity that holds only its id.
  const stored = readStoredEntity(store, patch.bucketKey, patch.id);
  const start = startingSlices(stored, patch.id);
  const existingEntity = overlayRelations(start.fields, [...start.lists]);
  const mergedEntity = mergeEntityRecord(
    existingEntity,
    patch.partial,
    patch.options
  );
  assertDeclaredLists(patch.bucketKey, mergedEntity, declaredPaths);

  const { changed, write } = planEntityWrite(
    patch.id,
    stored,
    mergedEntity,
    declaredPaths
  );

  if (write) {
    store.writeEntities(patch.bucketKey, [write]);
  }

  return changed;
};

/**
 * Changes one relation list of an entity and stores the outcome.
 *
 * 1. The ids of a list are stored once, in the list kept next to the
 *    entity. Only that list is written: the entity's fields keep their
 *    reference, so a reader of the fields is not notified.
 * 2. A patch that changes no id writes nothing and notifies nobody.
 * 3. The returned boolean is `true` when something was stored. The runtime
 *    builds its mutation event from it and does not read the ids before and
 *    after the write.
 * 4. A list that is not kept yet starts from the ids the fields hold at that
 *    path, if they hold a list there, and is kept on its own from then on.
 *    Starting to keep a list counts as a change, also when it stays empty.
 * 5. Duplicate ids in the patch are removed before it is applied.
 * 6. An entity that is not stored yet is created with `{ id }` as its
 *    fields.
 *
 * @param context - The store port, the schema's relations and the options.
 * @param patch - The bucket key and id of the entity, the path of the list,
 *   and what to do with it: a `kind` with `ids`, or `add` and `remove`.
 * @returns `true` when the list was changed, started to be kept, or the
 *   entity was created; `false` when nothing was stored.
 *
 * @example
 * // What each kind of patch makes of the kept list ['c1', 'c2']:
 * // { kind: 'append',  ids: ['c2', 'c3'] }   => ['c1', 'c2', 'c3']
 * // { kind: 'prepend', ids: ['c2', 'c0'] }   => ['c2', 'c0', 'c1']
 * // { kind: 'remove',  ids: ['c1'] }         => ['c2']
 * // { kind: 'replace', ids: ['c9'] }         => ['c9']
 * // { add: ['c3'], remove: ['c1'] }          => ['c2', 'c3']
 *
 * @example
 * // stored after an ingest: posts/p1 = { id: 'p1', comments: ['c1'] }
 * const appendKnownId: RelationOpsPatch = {
 *   kind: 'append',
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   relationPath: 'comments',
 *   ids: ['c1']
 * };
 *
 * applyRelationOps(context, appendKnownId);
 * // => false: the list holds 'c1' already, nothing is written and nobody
 * //    is notified.
 *
 * @example
 * // posts/p5 is not stored.
 * applyRelationOps(context, {
 *   kind: 'append',
 *   bucketKey: 'posts',
 *   id: 'p5',
 *   relationPath: 'comments',
 *   ids: ['c1']
 * });
 * // => true, posts/p5 = { id: 'p5', comments: ['c1'] }
 */
export const applyRelationOps = (
  context: GraphWriteContext,
  patch: RelationOpsPatch
): boolean => {
  const { store } = context;

  const stored = readStoredEntity(store, patch.bucketKey, patch.id);
  const start = startingSlices(stored, patch.id);
  const storedRelationIds = start.lists.get(patch.relationPath);

  // A list that is not kept yet starts from the ids the fields hold at that
  // path, if they hold a list there at all.
  const fieldValue = getValueAtPath(start.fields, patch.relationPath);
  const existingRelationIds =
    storedRelationIds ??
    dedupeStringArray(isStringArray(fieldValue) ? fieldValue : []);

  const mergedRelationIds = resolveRelationIdsAfterPatch(
    existingRelationIds,
    patch
  );
  const relationIdsChanged = !areStringArraysEqual(
    existingRelationIds,
    mergedRelationIds
  );

  // Nothing to store: the entity exists, the list is kept, and its ids are
  // the ones the patch asks for.
  if (
    stored !== undefined &&
    storedRelationIds !== undefined &&
    !relationIdsChanged
  ) {
    return false;
  }

  const lists = new Map(start.lists);
  lists.set(
    patch.relationPath,
    relationIdsChanged ? mergedRelationIds : existingRelationIds
  );

  // The list is kept on its own from here on, so the fields give the path up.
  const fields = removeValueAtPath(start.fields, patch.relationPath);

  store.writeEntities(patch.bucketKey, [{ id: patch.id, fields, lists }]);

  return true;
};

/**
 * Removes one entity and, when asked to, tells the caller's cascade hook.
 *
 * 1. The removal is the store port's `removeEntity`: the record and its lists
 *    go, and the id leaves its bucket's order.
 * 2. `options.onDeleteCascade` is called only when all three hold: an entity
 *    was really removed, the patch sets `cascade`, and the hook is given.
 * 3. Nothing else is deleted here. What a cascade removes is decided by the
 *    hook.
 *
 * @param context - The store port, the schema's relations and the options.
 * @param patch - The bucket key and id of the entity, and whether the cascade
 *   hook is to be told.
 * @returns `true` when an entity was removed, `false` when there was none.
 *
 * @example
 * // stored: posts/p1; options.onDeleteCascade is given.
 * deleteEntityPatch(context, { bucketKey: 'posts', id: 'p1', cascade: true });
 * // => true, and the hook is called with { bucketKey: 'posts', id: 'p1' }
 * deleteEntityPatch(context, { bucketKey: 'posts', id: 'p1', cascade: true });
 * // => false, already gone; the hook is not called again
 */
export const deleteEntityPatch = (
  context: GraphWriteContext,
  patch: DeleteEntityPatch
): boolean => {
  const { store, options } = context;
  const deleted = store.removeEntity(patch.bucketKey, patch.id);

  if (deleted && patch.cascade && options?.onDeleteCascade) {
    options.onDeleteCascade({
      bucketKey: patch.bucketKey,
      id: patch.id
    });
  }

  return deleted;
};
