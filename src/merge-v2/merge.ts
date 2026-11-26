import { type StringKeys, stringKeysOf } from '../utils/type-utils';
import { isPlainObject } from '../utils/guards';

/**
 * Merge Engine (v2)
 *
 * This module is intentionally structured around three phases:
 *
 * 1) Key Traversal
 *    - Iterate incoming keys for the current object scope.
 *
 * 2) Value Resolution
 *    - Dispatch merge behavior by value topology:
 *      scalar / object.
 *
 * 3) Commit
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

type PlainObjectKey = StringKeys<Record<string, unknown>>;

/**
 * Phase 2 helper (scalar strategy).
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
 * Phase 2 dispatcher:
 * Merge by topology (object/scalar).
 *
 * Decision tree:
 * 1) same reference/value => keep existing
 * 2) object + object => recurse into object phase pipeline
 * 3) otherwise => apply fixed scalar rule (incoming unless undefined)
 *
 * Example object recursion:
 * - existing: { content: { text: 'hello', media: { images: ['a.png'] } } }
 * - incoming: { content: { text: 'hi' } }
 * - result:   { content: { text: 'hi', media: { images: ['a.png'] } } }
 */
const resolveMergedValue = (
  existingValue: unknown,
  incomingValue: unknown
): unknown => {
  // Fast path: no effective change.
  if (Object.is(existingValue, incomingValue)) {
    return existingValue;
  }

  if (isPlainObject(existingValue) && isPlainObject(incomingValue)) {
    return mergeObject(existingValue, incomingValue);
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
 * Phase 3 helper:
 * Allocate output container lazily.
 */
const ensureResultObject = (
  currentResult: Record<string, unknown> | undefined,
  existing: Record<string, unknown>
): Record<string, unknown> => {
  return currentResult ?? { ...existing };
};

/**
 * Phase 1+2+3 orchestrator for object scopes.
 */
const mergeObject = (
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> => {
  let result: Record<string, unknown> | undefined;

  // Phase 1: key traversal at current scope.
  for (const key of stringKeysOf(incoming)) {
    const existingValue = existing[key];

    // Hard invariant check.
    if (shouldKeepExistingId(key, existingValue)) {
      continue;
    }

    const incomingValue = incoming[key];

    // Phase 2: value resolution.
    const mergedValue = resolveMergedValue(existingValue, incomingValue);

    // Phase 3: commit only if changed.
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
 * 2) Return original reference when unchanged, or a lazily-cloned structure when changed.
 */
export function mergeEntityRecord<T extends Record<string, unknown>>(
  existing: T,
  incoming: Partial<T> & Record<string, unknown>
): T {
  return mergeObject(existing, incoming) as T;
}
