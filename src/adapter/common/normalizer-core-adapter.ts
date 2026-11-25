import { mergeEntityRecord } from '../../merge-v2';
import {
  getValueAtPath,
  syncEntityRelations,
  setValueAtPath
} from './entity-store';
import { assertDeclaredLists, assertIngestPayload } from './input-rules';
import { applyNormalizedRelationOps } from './relation-store';
import {
  declaredListRelationPaths,
  type RelationResolver
} from './schema-relations';
import type { GraphStore } from './store-port';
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
 * Reads the stored entity, creating it first when there is none.
 *
 * 1. An entity that exists is returned as it is stored.
 * 2. A new entity starts as `{ id }`. That record is written before anything
 *    else, so the entity exists, and is in its bucket's order, from this point
 *    on, whatever the caller writes afterwards.
 *
 * @param store - The store port to read from and, for a new entity, write to.
 * @param bucketKey - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The stored record, or the `{ id }` record that was just written.
 *
 * @example
 * // posts/p1 is stored as { id: 'p1', title: 'Post 1' }; posts/p9 is not stored.
 * readOrCreateEntity(store, 'posts', 'p1');
 * // => { id: 'p1', title: 'Post 1' }, nothing is written
 * readOrCreateEntity(store, 'posts', 'p9');
 * // => { id: 'p9' }, and posts/p9 now exists with that record
 */
const readOrCreateEntity = (
  store: GraphStore,
  bucketKey: string,
  id: string
): EntityRecord => {
  const storedEntity = store.readEntity(bucketKey, id);
  if (storedEntity !== undefined) {
    return storedEntity;
  }

  const newEntity: EntityRecord = { id };
  store.writeEntity(bucketKey, id, newEntity);
  return newEntity;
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
 * 3. An entity whose merge changes nothing is not written, so nobody reading
 *    it is notified. Unchanged means equal by content, compared in depth.
 * 4. The relation lists of every entity are brought in line through
 *    `syncEntityRelations`, with the paths the schema declares for its bucket.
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
 * // posts/p2: created; the order of 'posts' is now ['p1', 'p2']
 * // result:   ['p1', 'p2']
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1', 'c2'] }
 * ingestNormalizedPayload(context, {
 *   entities: { posts: { p1: { id: 'p1', comments: ['c3'] } } },
 *   result: undefined
 * });
 * // posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c3'] }
 * // The title is kept; the list is replaced, not joined.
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

    for (const id of stringKeysOf(bucket)) {
      const candidate = bucket[id];
      if (!isEntityRecord(candidate)) {
        continue;
      }

      const existingEntity = readOrCreateEntity(store, bucketKey, id);
      const mergedEntity = mergeEntityRecord(existingEntity, candidate);
      const nextEntity = syncEntityRelations(
        store,
        bucketKey,
        id,
        mergedEntity,
        declaredPaths
      );

      if (!areEntityValuesEqual(existingEntity, nextEntity)) {
        store.writeEntity(bucketKey, id, nextEntity);
      }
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
 * 1. The returned boolean is the one answer to "did this write change the
 *    stored record?". The runtime builds its mutation event from it and does
 *    not read the entity before and after the write.
 * 2. The entity is written only when the merge gave a different record. A
 *    partial that changes nothing leaves the stored reference as it is, so
 *    nobody reading the entity is notified.
 * 3. The merged record is checked before anything is written
 *    (`assertDeclaredLists`). A record that breaks the rule throws and leaves
 *    the store as it was, also when the entity would have been new.
 * 4. An entity that is not stored yet starts as `{ id }`: the partial is
 *    merged into that record, and once the check has passed the entity is
 *    created with it. The creation alone does not count as a change: a
 *    partial that adds nothing to `{ id }` gives `false`, and the entity
 *    exists afterwards.
 * 5. The merge itself is `mergeEntityRecord`, with the `options` of the patch.
 * 6. The relation lists are brought in line through `syncEntityRelations`.
 * 7. The bucket key and the id of the patch are not checked here. The entry
 *    points check them before they call this (`AssertEntityRefFn`).
 *
 * @param context - The store port, the schema's relations and the options.
 * @param patch - The bucket key and id of the entity, the partial record to
 *   merge in, and optional merge options.
 * @returns `true` when the stored record was replaced, `false` when the merge
 *   left it as it was.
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
 * // => false, posts/p1 is the same object as before
 *
 * applyEntityMergePatch(context, {
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'New' }
 * });
 * // => true, posts/p1 = { id: 'p1', title: 'New', comments: ['c1'] }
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
  const storedEntity = store.readEntity(patch.bucketKey, patch.id);
  const existingEntity: EntityRecord = storedEntity ?? { id: patch.id };
  const mergedEntity = mergeEntityRecord(
    existingEntity,
    patch.partial,
    patch.options
  );
  assertDeclaredLists(patch.bucketKey, mergedEntity, declaredPaths);

  if (storedEntity === undefined) {
    store.writeEntity(patch.bucketKey, patch.id, existingEntity);
  }

  const syncedEntity = syncEntityRelations(
    store,
    patch.bucketKey,
    patch.id,
    mergedEntity,
    declaredPaths
  );

  const changed = !Object.is(existingEntity, syncedEntity);
  if (changed) {
    store.writeEntity(patch.bucketKey, patch.id, syncedEntity);
  }

  return changed;
};

/**
 * Changes one relation list of an entity and stores the outcome.
 *
 * 1. The returned boolean is `true` when the kept list or the entity record
 *    was replaced. The runtime builds its mutation event from it and does not
 *    read the ids before and after the write.
 * 2. The ids live in two places, and both are written: the list kept next to
 *    the entity, and the entity's field at `relationPath`. The field is set
 *    to the very array that is kept, so after the call both are one array.
 * 3. A consequence of point 2: a patch that changes no id still replaces the
 *    entity record once, when the field held an equal but different array,
 *    as it does after an ingest or an entity merge. The kept list is not
 *    replaced in that case, and nobody reading the list is notified.
 * 4. A list that is not kept yet is first stored with the ids the entity
 *    holds at that path, and only then changed.
 * 5. Duplicate ids in the patch are removed before it is applied.
 * 6. An entity that is not stored yet is created as `{ id }` first.
 *
 * @param context - The store port, the schema's relations and the options.
 * @param patch - The bucket key and id of the entity, the path of the list,
 *   and what to do with it: a `kind` with `ids`, or `add` and `remove`.
 * @returns `true` when the kept list or the entity record was replaced,
 *   `false` when both were left as they were.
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
 * // => true: the ids are the same, but posts/p1 is replaced so that its
 * //    `comments` is the kept array. The list's readers are not notified.
 * applyRelationOps(context, appendKnownId);
 * // => false: nothing is written.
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

  const existingEntity = readOrCreateEntity(store, patch.bucketKey, patch.id);
  const currentPathValue = getValueAtPath(existingEntity, patch.relationPath);
  const fallbackIds = dedupeStringArray(
    isStringArray(currentPathValue) ? currentPathValue : []
  );

  const storedLists = store.readEntityLists(patch.bucketKey, patch.id);
  const storedRelationIds = storedLists?.get(patch.relationPath);
  const trackedLists = new Map(storedLists ?? []);

  // A list that is not kept yet is first stored with the ids the entity
  // holds at that path, and only then changed.
  if (storedRelationIds === undefined) {
    trackedLists.set(patch.relationPath, fallbackIds);
    store.writeEntityLists(patch.bucketKey, patch.id, trackedLists);
  }

  const existingRelationIds = storedRelationIds ?? fallbackIds;
  const mergedRelationIds = resolveRelationIdsAfterPatch(
    existingRelationIds,
    patch
  );

  const relationIdsChanged = !areStringArraysEqual(
    existingRelationIds,
    mergedRelationIds
  );
  const finalRelationIds = relationIdsChanged
    ? mergedRelationIds
    : existingRelationIds;

  if (relationIdsChanged) {
    const changedLists = new Map(trackedLists);
    changedLists.set(patch.relationPath, mergedRelationIds);
    store.writeEntityLists(patch.bucketKey, patch.id, changedLists);
  }

  const updatedEntity = setValueAtPath(
    existingEntity,
    patch.relationPath,
    finalRelationIds
  );

  const entityChanged = !Object.is(updatedEntity, existingEntity);
  if (entityChanged) {
    store.writeEntity(patch.bucketKey, patch.id, updatedEntity);
  }

  return relationIdsChanged || entityChanged;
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
