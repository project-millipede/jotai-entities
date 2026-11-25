import type { EntityRecord } from './types';
import { dedupeStringArray, isStringArray } from '../../utils/string-array';
import { isPlainObject } from '../../utils/guards';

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

/**
 * Immutably removes the value at a dotted path from an entity record.
 *
 * 1. Only the last segment is removed: the objects on the way to it stay,
 *    also when one of them is left empty.
 * 2. The record itself is returned when there is nothing at the path.
 *
 * @param input - The record to remove from (not mutated).
 * @param path - The dotted path of the value.
 * @returns A record without that value, or `input` when it had none.
 *
 * @example
 * removeValueAtPath({ id: 'p1', comments: ['c1'] }, 'comments');
 * // => { id: 'p1' }
 * removeValueAtPath({ id: 'p1', meta: { note: 'n', editors: ['u1'] } }, 'meta.editors');
 * // => { id: 'p1', meta: { note: 'n' } }
 * removeValueAtPath({ id: 'p1' }, 'comments');
 * // => the same record
 */
export const removeValueAtPath = (
  input: EntityRecord,
  path: string
): EntityRecord => {
  const [head, ...tail] = parsePathSegments(path);
  if (head === undefined || !Object.hasOwn(input, head)) {
    return input;
  }

  const { [head]: headValue, ...rest } = input;

  if (tail.length === 0) {
    return rest;
  }

  if (!isPlainObject(headValue)) {
    return input;
  }

  const updatedChild = removeValueAtPath(headValue, tail.join('.'));
  if (Object.is(updatedChild, headValue)) {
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
 * An entity record taken apart into the slices that are stored separately.
 *
 * 1. `fields`: the entity's own fields, everything that is not a list
 *    relation.
 * 2. `lists`: the ids of each list relation, by its path.
 *
 * @example
 * // { id: 'p1', title: 'Post 1', comments: ['c1'] } with 'comments' declared:
 * const slices: EntitySlices = {
 *   fields: { id: 'p1', title: 'Post 1' },
 *   lists: new Map([['comments', ['c1']]])
 * };
 */
export type EntitySlices = {
  fields: EntityRecord;
  lists: Map<string, string[]>;
};

/**
 * Takes an entity record apart into its own fields and its lists.
 *
 * 1. A path counts as a list when the schema declares it and it holds a list
 *    of string ids (`resolveListRelationPaths`). Its ids go to `lists`,
 *    without duplicates, and the path is taken out of `fields`.
 * 2. Everything else stays in `fields`: plain data, a declared path that
 *    holds `null`, and arrays the schema does not declare.
 * 3. A list inside a plain object leaves the rest of that object in
 *    `fields`.
 * 4. `overlayRelations(fields, [...lists])` gives the record back.
 *
 * @param record - The whole entity record.
 * @param declaredPaths - The list-relation paths the schema declares for the
 *   entity's bucket.
 * @returns The fields and the lists of the record.
 *
 * @example
 * splitEntityRecord(
 *   {
 *     id: 'p1',
 *     tags: ['a', 'a'],
 *     meta: { note: 'n', editors: ['u1', 'u1'] },
 *     comments: ['c1']
 *   },
 *   ['comments', 'meta.editors']
 * );
 * // => {
 * //   fields: { id: 'p1', tags: ['a', 'a'], meta: { note: 'n' } },
 * //   lists: Map { 'comments' => ['c1'], 'meta.editors' => ['u1'] }
 * // }
 */
export const splitEntityRecord = (
  record: EntityRecord,
  declaredPaths: readonly string[]
): EntitySlices => {
  const lists = new Map<string, string[]>();
  let fields = record;

  for (const relationPath of resolveListRelationPaths(record, declaredPaths)) {
    const ids = getValueAtPath(record, relationPath);

    lists.set(relationPath, dedupeStringArray(isStringArray(ids) ? ids : []));
    fields = removeValueAtPath(fields, relationPath);
  }

  return { fields, lists };
};
