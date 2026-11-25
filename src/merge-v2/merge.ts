import type {
  IdArrayOperations,
  MergeFieldPolicies,
  MergeOptions
} from './types';
import {
  areStringArraysEqual,
  dedupeStringArray,
  isStringArray
} from '../utils/string-array';
import { applyIdArrayOperations } from './relation-operations';
import {
  describeValueKind,
  type StringKeys,
  stringKeysOf
} from '../utils/type-utils';
import { isArray, isPlainObject } from '../utils/guards';

/**
 * Merge Engine (v2)
 *
 * This module is intentionally structured around four phases:
 *
 * 1) Policy Resolution
 *    - Resolve id-array operation mode directly from options + fieldPolicies.
 *
 * 2) Key Traversal
 *    - Iterate incoming keys for the current object scope.
 *
 * 3) Value Resolution
 *    - Dispatch merge behavior by value topology:
 *      scalar / array / object.
 *
 * 4) Commit
 *    - Only write changed values (Object.is guard).
 *    - Allocate result objects lazily on first actual change.
 *
 * Hard invariant:
 * - If an `id` already exists, incoming must never overwrite it.
 *
 * Strategy examples:
 *
 * Object strategy (recursive merge):
 * - existing: { profile: { firstName: 'Ada', lastName: 'Lovelace' } }
 * - incoming: { profile: { firstName: 'Grace' } }
 * - result:   { profile: { firstName: 'Grace', lastName: 'Lovelace' } }
 *
 * Array strategy:
 * - relation-id operations (`idArrayOps: true`):
 *   existing: { friends: ['u2', 'u3'] }
 *   incoming: { friends: { remove: ['u2'], add: ['u4'] } }
 *   result:   { friends: ['u3', 'u4'] }
 * - non-relation arrays:
 *   existing: { votes: ['v1', 'v2'] }
 *   incoming: { votes: ['v3'] }
 *   result:   { votes: ['v3'] }
 *
 * Primitive strategy (scalars):
 * - fixed rule (incoming wins unless incoming is undefined):
 *   existing: { marker: 'A' }
 *   incoming: { marker: 'B' }
 *   result:   { marker: 'B' }
 */

/**
 * Resolve idArrayOps mode directly for a path.
 *
 * Precedence:
 * 1) path-specific flag from fieldPolicies
 * 2) default false
 */
type FieldPolicies = MergeFieldPolicies;
type PlainObjectKey = StringKeys<Record<string, unknown>>;

const EMPTY_FIELD_POLICIES: FieldPolicies = Object.freeze({});

const isIdArrayOpsEnabled = (
  path: string,
  fieldPolicies: FieldPolicies
): boolean => {
  return fieldPolicies[path] === true;
};

const appendPath = (path: string, key: PlainObjectKey): string => {
  return path === '' ? key : `${path}.${key}`;
};

/**
 * Parse incoming relation-id updates.
 *
 * Accepted input:
 * - string[] => interpreted as add[]
 * - { add?: string[]; remove?: string[] }
 *
 * Operation key source:
 * - `add` / `remove` map to `IdArrayOperations` keys in `merge-v2/types.ts`.
 * - The same operation semantics are exposed by adapter patch APIs
 *   (`RelationOpsPatch`) in `adapter/common/types.ts`.
 *
 * Invalid object payloads are rejected (return undefined):
 * - object has `add` but value is not an array
 * - object has `remove` but value is not an array
 */
type ParsedIdArrayOperationsObject = {
  add: readonly unknown[] | undefined;
  remove: readonly unknown[] | undefined;
};

const parseIdArrayOperationsObject = (
  incomingValue: unknown
): ParsedIdArrayOperationsObject | undefined => {
  if (!isPlainObject(incomingValue)) {
    return undefined;
  }

  const hasAdd = Object.hasOwn(incomingValue, 'add');
  const hasRemove = Object.hasOwn(incomingValue, 'remove');

  if (!hasAdd && !hasRemove) {
    return undefined;
  }

  const addValue = hasAdd ? incomingValue.add : undefined;
  const removeValue = hasRemove ? incomingValue.remove : undefined;

  if (hasAdd && !isArray(addValue)) {
    return undefined;
  }

  if (hasRemove && !isArray(removeValue)) {
    return undefined;
  }

  // Both keys are now either absent or hold an array. The guards are asked
  // once more here because the checks above depend on `hasAdd` / `hasRemove`
  // and therefore do not narrow the values on their own.
  return {
    add: isArray(addValue) ? addValue : undefined,
    remove: isArray(removeValue) ? removeValue : undefined
  };
};

/**
 * Checks that an id list holds strings only, and throws when it does not.
 *
 * 1. A value that is not a string is never dropped from an id list. Dropping
 *    it would lose data without anybody noticing, so the merge stops.
 * 2. The message names the field and the first value that is not a string.
 *
 * @param path - The dotted path of the field, used in the message only.
 * @param values - The list to check (not mutated).
 * @returns Nothing. After the call TypeScript treats `values` as strings.
 * @throws {TypeError} When a value in the list is not a string.
 *
 * @example
 * assertIdList('comments', ['c1', 'c2']);
 * // passes
 * assertIdList('comments', ['c1', 3]);
 * // TypeError: Field "comments": an id list must hold strings only, got
 * // number at index 1.
 */
function assertIdList(
  path: string,
  values: readonly unknown[]
): asserts values is readonly string[] {
  for (const [index, value] of values.entries()) {
    if (typeof value !== 'string') {
      throw new TypeError(
        `Field "${path}": an id list must hold strings only, got ${describeValueKind(value)} at index ${index}.`
      );
    }
  }
}

const resolveIdArrayOperations = (
  incomingValue: unknown,
  path: string
): IdArrayOperations | undefined => {
  if (isArray(incomingValue)) {
    assertIdList(path, incomingValue);
    return { add: dedupeStringArray(incomingValue), remove: [] };
  }

  const operationsObject = parseIdArrayOperationsObject(incomingValue);
  if (!operationsObject) {
    return undefined;
  }

  const { add = [], remove = [] } = operationsObject;
  assertIdList(path, add);
  assertIdList(path, remove);

  return {
    add: dedupeStringArray(add),
    remove: dedupeStringArray(remove)
  };
};

/**
 * Normalize existing relation-id array state.
 *
 * - undefined -> empty list (allows first add)
 * - non-array/non-undefined -> invalid shape for id-array mode
 */
const normalizeExistingIdArray = (
  existingValue: unknown,
  path: string
): string[] | undefined => {
  if (existingValue === undefined) {
    return [];
  }

  if (!isArray(existingValue)) {
    return undefined;
  }

  assertIdList(path, existingValue);
  return dedupeStringArray(existingValue);
};

/**
 * Relation-id array strategy (`idArrayOps` mode).
 *
 * Rules:
 * - ids are strings only; any other value in a list throws a `TypeError`
 *   (see `assertIdList`)
 * - remove runs first, then add
 * - keep existing order for retained ids
 * - append new ids in add order
 */
const mergeIdArray = (
  existingValue: unknown,
  incomingValue: unknown,
  path: string
): unknown => {
  const operations = resolveIdArrayOperations(incomingValue, path);
  if (!operations) {
    return existingValue;
  }

  const existingIds = normalizeExistingIdArray(existingValue, path);
  if (!existingIds) {
    return existingValue;
  }

  const mergedIds = applyIdArrayOperations(existingIds, operations);

  // Keep undefined when no ids exist and operations are effectively empty.
  if (existingValue === undefined && mergedIds.length === 0) {
    return existingValue;
  }

  if (
    isStringArray(existingValue) &&
    areStringArraysEqual(existingValue, mergedIds)
  ) {
    return existingValue;
  }

  return mergedIds;
};

/**
 * Phase 3 helper (scalar strategy).
 *
 * Fixed behavior:
 * - incoming wins unless incoming is undefined.
 *
 * Example:
 * - existing: 'flat', incoming: 'solid' => 'solid'
 * - incoming undefined:
 *   existing: 'flat', incoming: undefined => 'flat'
 */
const resolveScalar = (
  existingValue: unknown,
  incomingValue: unknown
): unknown => {
  if (incomingValue === undefined) {
    return existingValue;
  }

  return incomingValue;
};

/**
 * Phase 3 dispatcher:
 * Merge by topology (array/object/scalar).
 *
 * Decision tree:
 * 1) same reference/value => keep existing
 * 2) idArrayOps path => apply relation-id operations
 * 3) object + object => recurse into object phase pipeline
 * 4) otherwise => apply fixed scalar rule (incoming unless undefined)
 *
 * Example object recursion:
 * - existing: { content: { text: 'hello', media: { images: ['a.png'] } } }
 * - incoming: { content: { text: 'hi' } }
 * - result:   { content: { text: 'hi', media: { images: ['a.png'] } } }
 */
const resolveMergedValue = (
  existingValue: unknown,
  incomingValue: unknown,
  path: string,
  fieldPolicies: FieldPolicies
): unknown => {
  // Fast path: no effective change.
  if (Object.is(existingValue, incomingValue)) {
    return existingValue;
  }

  if (isIdArrayOpsEnabled(path, fieldPolicies)) {
    return mergeIdArray(existingValue, incomingValue, path);
  }

  if (isPlainObject(existingValue) && isPlainObject(incomingValue)) {
    return mergeObject(existingValue, incomingValue, path, fieldPolicies);
  }

  return resolveScalar(existingValue, incomingValue);
};

/**
 * Invariant helper:
 * Once an id exists, it cannot be overwritten.
 *
 * Example:
 * - existing: { id: 'u1' }
 * - incoming: { id: 'u2' }
 * - result keeps id 'u1'
 */
const shouldKeepExistingId = (
  key: PlainObjectKey,
  existingValue: unknown
): boolean => {
  return key === 'id' && existingValue !== undefined;
};

/**
 * Phase 4 helper:
 * Allocate output container lazily.
 */
const ensureResultObject = (
  currentResult: Record<string, unknown> | undefined,
  existing: Record<string, unknown>
): Record<string, unknown> => {
  return currentResult ?? { ...existing };
};

/**
 * Phase 2+3+4 orchestrator for object scopes.
 */
const mergeObject = (
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  path: string,
  fieldPolicies: FieldPolicies
): Record<string, unknown> => {
  let result: Record<string, unknown> | undefined;

  // Phase 2: key traversal at current scope.
  for (const key of stringKeysOf(incoming)) {
    const pathWithKey = appendPath(path, key);
    const existingValue = existing[key];

    // Hard invariant check.
    if (shouldKeepExistingId(key, existingValue)) {
      continue;
    }

    const incomingValue = incoming[key];

    // Phase 3: value resolution.
    const mergedValue = resolveMergedValue(
      existingValue,
      incomingValue,
      pathWithKey,
      fieldPolicies
    );

    // Phase 4: commit only if changed.
    if (Object.is(mergedValue, existingValue)) {
      continue;
    }

    result = ensureResultObject(result, existing);
    result[key] = mergedValue;
  }

  return result ?? existing;
};

/**
 * Entry point walkthrough:
 *
 * 1) Merge object recursively using phased pipeline.
 * 2) Resolve id-array mode directly from options when needed.
 * 3) Return original reference when unchanged, or a lazily-cloned structure when changed.
 */
export function mergeEntityRecord<T extends Record<string, unknown>>(
  existing: T,
  incoming: Partial<T> & Record<string, unknown>,
  options?: MergeOptions
): T {
  const fieldPolicies = options?.fieldPolicies ?? EMPTY_FIELD_POLICIES;
  return mergeObject(existing, incoming, '', fieldPolicies) as T;
}
