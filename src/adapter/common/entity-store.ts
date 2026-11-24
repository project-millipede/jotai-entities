import { atom } from 'jotai/vanilla';
import {
  ensureEntityRelationSlotAtom,
  type AdapterRegistry,
  type EntityRelationMap,
  type RelationIdsAtom
} from './atom-graph-registry';
import type { AdapterStore, EntityRecord } from './types';
import {
  areStringArraysEqual,
  dedupeStringArray,
  isStringArray
} from '../../utils/string-array';
import { isArray, isPlainObject } from '../../utils/guards';
import { stringKeysOf } from '../../utils/type-utils';

/**
 * Utility helper: normalize dotted path syntax into clean path segments.
 * This is pure data-path parsing and does not interact with atoms/store.
 */
const parsePathSegments = (path: string): string[] => {
  return path.split('.').filter(Boolean);
};

/**
 * Utility helper: get a nested value from an entity record by dotted path.
 * Returns `undefined` when traversal reaches a non-object or missing segment.
 */
export const getValueAtPath = (input: EntityRecord, path: string): unknown => {
  if (!path) {
    return input;
  }

  let cursor: unknown = input;

  for (const segment of parsePathSegments(path)) {
    if (!isPlainObject(cursor)) {
      return undefined;
    }

    cursor = cursor[segment];
  }

  return cursor;
};

/**
 * Utility helper: immutably set a nested value in an entity record by dotted path.
 * Preserves identity when no effective change is produced.
 */
export const setValueAtPath = (
  input: EntityRecord,
  path: string,
  value: unknown
): EntityRecord => {
  const [head, ...tail] = parsePathSegments(path);
  if (head === undefined) {
    return input;
  }

  const currentHeadValue = input[head];

  if (tail.length === 0) {
    if (Object.is(currentHeadValue, value)) {
      return input;
    }

    return {
      ...input,
      [head]: value
    };
  }

  const nextObject: EntityRecord = isPlainObject(currentHeadValue)
    ? currentHeadValue
    : {};

  const updatedChild = setValueAtPath(nextObject, tail.join('.'), value);
  if (Object.is(updatedChild, nextObject)) {
    return input;
  }

  return {
    ...input,
    [head]: updatedChild
  };
};

export const collectRelationPaths = (
  input: unknown,
  basePath = ''
): string[] => {
  if (!isPlainObject(input)) {
    return [];
  }

  const paths: string[] = [];
  const inputRecord: EntityRecord = input;

  for (const key of stringKeysOf(inputRecord)) {
    const value = inputRecord[key];
    const nextPath = basePath ? `${basePath}.${key}` : key;

    if (isStringArray(value)) {
      paths.push(nextPath);
      continue;
    }

    if (isPlainObject(value)) {
      paths.push(...collectRelationPaths(value, nextPath));
    }
  }

  return paths;
};

export const overlayRelations = (
  baseEntity: EntityRecord,
  relationEntries: ReadonlyArray<readonly [string, string[]]>
): EntityRecord => {
  let output = baseEntity;

  for (const [path, ids] of relationEntries) {
    output = setValueAtPath(output, path, ids);
  }

  return output;
};

/**
 * Decides which paths of an entity are list relations.
 *
 * - `declaredPaths` given (adapter bound to a schema): exactly the declared
 *   paths that currently hold a list of string ids. Any other array of strings
 *   in the entity (`tags`, `keywords`, ...) is plain data and is left alone.
 * - `declaredPaths` undefined (no schema): every array of strings found in the
 *   entity, which is the best that can be done from the data alone.
 */
export const resolveListRelationPaths = (
  inputEntity: EntityRecord,
  declaredPaths: readonly string[] | undefined
): string[] => {
  if (declaredPaths === undefined) {
    return collectRelationPaths(inputEntity);
  }

  return declaredPaths.filter(path =>
    isStringArray(getValueAtPath(inputEntity, path))
  );
};

export const syncEntityRelations = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string,
  id: string,
  inputEntity: EntityRecord,
  declaredPaths: readonly string[] | undefined
): EntityRecord => {
  const relationPaths = resolveListRelationPaths(inputEntity, declaredPaths);
  const relationPathSet = new Set(relationPaths);
  const relationSlotAtom = ensureEntityRelationSlotAtom(registry, bucketKey, id);
  const relationSlotValue = store.get(relationSlotAtom);
  const currentRelationMap: EntityRelationMap =
    relationSlotValue ?? new Map<string, RelationIdsAtom>();

  let nextRelationMap = currentRelationMap;
  let normalizedEntity = inputEntity;

  for (const relationPath of relationPaths) {
    const currentValue = getValueAtPath(normalizedEntity, relationPath);
    const normalizedIds = dedupeStringArray(
      isArray(currentValue) ? currentValue : []
    );

    if (
      !isStringArray(currentValue) ||
      !areStringArraysEqual(currentValue, normalizedIds)
    ) {
      normalizedEntity = setValueAtPath(
        normalizedEntity,
        relationPath,
        normalizedIds
      );
    }

    let relationIdsAtom = nextRelationMap.get(relationPath);
    if (!relationIdsAtom) {
      if (nextRelationMap === currentRelationMap) {
        nextRelationMap = new Map(currentRelationMap);
      }
      relationIdsAtom = atom<string[]>(normalizedIds);
      nextRelationMap.set(relationPath, relationIdsAtom);
      continue;
    }

    const prevRelationIds = store.get(relationIdsAtom);
    if (!areStringArraysEqual(prevRelationIds, normalizedIds)) {
      store.set(relationIdsAtom, normalizedIds);
    }
  }

  for (const existingPath of currentRelationMap.keys()) {
    if (relationPathSet.has(existingPath)) {
      continue;
    }

    if (nextRelationMap === currentRelationMap) {
      nextRelationMap = new Map(currentRelationMap);
    }
    nextRelationMap.delete(existingPath);
  }

  if (nextRelationMap !== currentRelationMap || !relationSlotValue) {
    store.set(relationSlotAtom, nextRelationMap);
  }

  return normalizedEntity;
};
