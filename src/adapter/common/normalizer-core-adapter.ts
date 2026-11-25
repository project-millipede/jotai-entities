import { mergeEntityRecord } from '../../merge-v2';
import {
  getValueAtPath,
  syncEntityRelations,
  setValueAtPath
} from './entity-store';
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
  dedupeStringArray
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

export const ingestNormalizedPayload = (
  context: GraphWriteContext,
  payload: IngestPayload
): void => {
  const { store, relationResolver } = context;
  const buckets = payload.entities;
  if (!isRecord(buckets)) {
    return;
  }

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
      const nextEntity = syncEntityRelations(
        store,
        bucketKey,
        id,
        candidate,
        declaredPaths
      );

      if (!areEntityValuesEqual(existingEntity, nextEntity)) {
        store.writeEntity(bucketKey, id, nextEntity);
      }
    }
  }

  store.writeResult(payload.result);
};

export const applyEntityMergePatch = (
  context: GraphWriteContext,
  patch: EntityMergePatch
): boolean => {
  /**
   * Strategy:
   * The write layer is the single source of truth for "did this mutation
   * actually change observable state?".
   *
   * Returning this boolean lets runtime emit events without read-before/read-after
   * probes around the write path.
   */
  const { store, relationResolver } = context;

  const existingEntity = readOrCreateEntity(store, patch.bucketKey, patch.id);
  const mergedEntity = mergeEntityRecord(
    existingEntity,
    patch.partial,
    patch.options
  );

  const syncedEntity = syncEntityRelations(
    store,
    patch.bucketKey,
    patch.id,
    mergedEntity,
    declaredListRelationPaths(relationResolver, patch.bucketKey)
  );

  const changed = !Object.is(existingEntity, syncedEntity);
  if (changed) {
    store.writeEntity(patch.bucketKey, patch.id, syncedEntity);
  }

  return changed;
};

export const applyRelationOps = (
  context: GraphWriteContext,
  patch: RelationOpsPatch
): boolean => {
  /**
   * Strategy:
   * Compute both relation-level and entity-path-level changes here, then return
   * one aggregated "changed" signal.
   *
   * Runtime can consume this signal directly instead of re-reading relation ids
   * before and after the operation for event diffing.
   */
  const { store } = context;

  const existingEntity = readOrCreateEntity(store, patch.bucketKey, patch.id);
  const currentPathValue = getValueAtPath(existingEntity, patch.relationPath);
  const fallbackIds = dedupeStringArray(
    isArray(currentPathValue) ? currentPathValue : []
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
