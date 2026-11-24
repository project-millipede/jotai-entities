import { atom } from 'jotai/vanilla';
import { mergeEntityRecord } from '../../merge-v2';
import {
  getValueAtPath,
  syncEntityRelations,
  setValueAtPath
} from './entity-store';
import {
  ensureEntityAtom,
  ensureEntityRelationSlotAtom,
  removeEntity,
  type AdapterRegistry,
  type EntityRelationMap,
  type RelationIdsAtom
} from './atom-graph-registry';
import { applyNormalizedRelationOps } from './relation-store';
import { declaredListRelationPaths } from './schema-relations';
import type {
  AdapterStore,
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

export const ingestNormalizedPayload = (
  store: AdapterStore,
  registry: AdapterRegistry,
  payload: IngestPayload
): void => {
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
    const declaredPaths = declaredListRelationPaths(
      registry.relationResolver,
      bucketKey
    );

    for (const id of stringKeysOf(bucket)) {
      const candidate = bucket[id];
      if (!isEntityRecord(candidate)) {
        continue;
      }

      const entityAtom = ensureEntityAtom(store, registry, bucketKey, id, {
        id
      });

      const existingEntity = store.get(entityAtom);
      const nextEntity = syncEntityRelations(
        store,
        registry,
        bucketKey,
        id,
        candidate,
        declaredPaths
      );

      if (!areEntityValuesEqual(existingEntity, nextEntity)) {
        store.set(entityAtom, nextEntity);
      }
    }
  }

  store.set(registry.rootResultAtom, payload.result);
};

export const applyEntityMergePatch = (
  store: AdapterStore,
  registry: AdapterRegistry,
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
  const entityAtom = ensureEntityAtom(
    store,
    registry,
    patch.bucketKey,
    patch.id,
    {
      id: patch.id
    }
  );

  const existingEntity = store.get(entityAtom);
  const mergedEntity = mergeEntityRecord(
    existingEntity,
    patch.partial,
    patch.options
  );

  const syncedEntity = syncEntityRelations(
    store,
    registry,
    patch.bucketKey,
    patch.id,
    mergedEntity,
    declaredListRelationPaths(registry.relationResolver, patch.bucketKey)
  );

  const changed = !Object.is(existingEntity, syncedEntity);
  if (changed) {
    store.set(entityAtom, syncedEntity);
  }

  return changed;
};

export const applyRelationOps = (
  store: AdapterStore,
  registry: AdapterRegistry,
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
  const entityAtom = ensureEntityAtom(
    store,
    registry,
    patch.bucketKey,
    patch.id,
    {
      id: patch.id
    }
  );

  const existingEntity = store.get(entityAtom);
  const currentPathValue = getValueAtPath(existingEntity, patch.relationPath);
  const fallbackIds = dedupeStringArray(
    isArray(currentPathValue) ? currentPathValue : []
  );

  const relationSlotAtom = ensureEntityRelationSlotAtom(
    registry,
    patch.bucketKey,
    patch.id
  );

  const relationSlotValue = store.get(relationSlotAtom);
  const currentRelationMap: EntityRelationMap =
    relationSlotValue ?? new Map<string, RelationIdsAtom>();
  let nextRelationMap = currentRelationMap;
  let relationIdsAtom = currentRelationMap.get(patch.relationPath);

  if (!relationIdsAtom) {
    relationIdsAtom = atom<string[]>(fallbackIds);
    nextRelationMap = new Map(currentRelationMap);
    nextRelationMap.set(patch.relationPath, relationIdsAtom);
    store.set(relationSlotAtom, nextRelationMap);
  }

  const existingRelationIds = store.get(relationIdsAtom);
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
    store.set(relationIdsAtom, mergedRelationIds);
  }

  const updatedEntity = setValueAtPath(
    existingEntity,
    patch.relationPath,
    finalRelationIds
  );

  const entityChanged = !Object.is(updatedEntity, existingEntity);
  if (entityChanged) {
    store.set(entityAtom, updatedEntity);
  }

  return relationIdsChanged || entityChanged;
};

export const deleteEntityPatch = (
  store: AdapterStore,
  registry: AdapterRegistry,
  patch: DeleteEntityPatch
): boolean => {
  const deleted = removeEntity(store, registry, patch.bucketKey, patch.id);

  if (deleted && patch.cascade && registry.options?.onDeleteCascade) {
    registry.options.onDeleteCascade({
      bucketKey: patch.bucketKey,
      id: patch.id
    });
  }

  return deleted;
};
