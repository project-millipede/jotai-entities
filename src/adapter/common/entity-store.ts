import type { GraphStore } from './store-port';
import type { EntityRecord } from './types';
import {
  areStringArraysEqual,
  dedupeStringArray,
  isStringArray
} from '../../utils/string-array';
import { isArray, isPlainObject } from '../../utils/guards';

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
 * Decides which paths of an entity are list relations: exactly the paths the
 * schema declares that currently hold a list of string ids.
 *
 * Any other array of strings in the entity (`tags`, `keywords`, ...) is plain
 * data and is left alone. Nothing is read off the data: without a declaration
 * a field is never a relation.
 */
export const resolveListRelationPaths = (
  inputEntity: EntityRecord,
  declaredPaths: readonly string[]
): string[] => {
  return declaredPaths.filter(path =>
    isStringArray(getValueAtPath(inputEntity, path))
  );
};

/**
 * Brings the lists kept for an entity in line with the list relations the
 * entity record holds.
 *
 * 1. A list whose ids did not change keeps the stored array, so nobody
 *    reading that list is notified.
 * 2. The lists are written only when one of them changed, a path was added
 *    or dropped, or none were ever written for this entity.
 * 3. A kept list is dropped when the record no longer holds a list at its
 *    path.
 * 4. Duplicate ids are removed, in the kept list and in the returned record.
 *
 * @param store - The store port to read the kept lists from and write to.
 * @param bucketKey - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @param inputEntity - The entity record as it is about to be stored.
 * @param declaredPaths - The list-relation paths the schema declares for the
 *   bucket.
 * @returns The record with its relation lists free of duplicates; the given
 *   record itself when no list had any.
 *
 * @example
 * // kept lists of posts/p1: Map { 'comments' => ['c1'] }
 * const post = { id: 'p1', title: 'New title', comments: ['c1'] };
 *
 * syncEntityRelations(store, 'posts', 'p1', post, ['comments']) === post;
 * // => true, and nothing is written: the ids are the ones already kept.
 *
 * @example
 * // kept lists of posts/p1: Map { 'comments' => ['c1'] }
 * const post = { id: 'p1', comments: ['c1', 'c2', 'c2'] };
 *
 * syncEntityRelations(store, 'posts', 'p1', post, ['comments']);
 * // => { id: 'p1', comments: ['c1', 'c2'] }
 * // written: Map { 'comments' => ['c1', 'c2'] }
 *
 * @example
 * // kept lists of posts/p1: Map { 'comments' => ['c1', 'c2'] }
 * syncEntityRelations(store, 'posts', 'p1', { id: 'p1' }, ['comments']);
 * // => { id: 'p1' }
 * // written: an empty Map, the 'comments' list is dropped
 */
export const syncEntityRelations = (
  store: GraphStore,
  bucketKey: string,
  id: string,
  inputEntity: EntityRecord,
  declaredPaths: readonly string[]
): EntityRecord => {
  const relationPaths = resolveListRelationPaths(inputEntity, declaredPaths);
  const storedLists = store.readEntityLists(bucketKey, id);
  const nextLists = new Map<string, string[]>();

  let listsChanged = false;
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

    const storedIds = storedLists?.get(relationPath);
    if (
      storedIds !== undefined &&
      areStringArraysEqual(storedIds, normalizedIds)
    ) {
      // Unchanged: hand the stored array back, not the equal new one, so the
      // store leaves that list alone.
      nextLists.set(relationPath, storedIds);
      continue;
    }

    nextLists.set(relationPath, normalizedIds);
    listsChanged = true;
  }

  const pathDropped =
    storedLists !== undefined &&
    [...storedLists.keys()].some(path => !nextLists.has(path));

  // Written only when a list changed, a path was added or dropped, or no
  // lists were ever written for this entity.
  if (listsChanged || pathDropped || storedLists === undefined) {
    store.writeEntityLists(bucketKey, id, nextLists);
  }

  return normalizedEntity;
};
