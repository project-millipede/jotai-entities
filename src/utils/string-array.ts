import { OrderedSetAccumulator } from '../types';
import { isArray } from './guards';

/**
 * Type guard to determine if an unknown value is an array of strings.
 *
 * Performs two validation steps:
 * 1. Array check: Verifies the value is actually an array.
 * 2. Element type check: Iterates through each element to verify all are strings.
 *
 * Key behaviors:
 * 1. Empty arrays: Returns `true` (vacuously all elements are strings).
 * 2. Mixed arrays: Returns `false` if any single element is not a string.
 * 3. Type narrowing: When returning `true`, TypeScript narrows the type to `string[]`.
 * 4. Early exit: Returns `false` immediately on the first non-string element.
 *
 * Performance: O(n) where n = array length in the worst case (all strings).
 * Performs single pass without allocating iterators.
 *
 * @param value - The value to test (not mutated).
 */
export const isStringArray = (value: unknown): value is string[] => {
  if (!isArray(value)) {
    return false;
  }

  for (const entry of value) {
    if (typeof entry !== 'string') {
      return false;
    }
  }

  return true;
};

/**
 * Compare two string arrays for strict equality.
 *
 * Arrays are considered equal only if they have the same length and
 * identical strings at every index (order-sensitive).
 *
 * Key behaviors:
 * 1. Reference equality:
 *    If both arguments reference the same array, returns true immediately (O(1)).
 * 2. Length check:
 *    Arrays of different lengths are never equal.
 * 3. Strict comparison:
 *    Uses === for string comparison (case-sensitive).
 * 4. Order-sensitive:
 *    `['a', 'b']` is not equal to `['b', 'a']`.
 * 5. Short-circuit:
 *    Returns false on the first mismatched element.
 *
 * Performance: O(n) where n = length of arrays.
 * Performs single pass without allocating iterators.
 *
 * Example:
 * // Identity
 * const arr = ['a', 'b'];
 * areStringArraysEqual(arr, arr)                 // true
 *
 * // Equality
 * areStringArraysEqual(['a', 'b'], ['a', 'b'])   // true
 * areStringArraysEqual(['a', 'b'], ['a', 'c'])   // false (value mismatch)
 * areStringArraysEqual(['a', 'b'], ['a'])        // false (length mismatch)
 * areStringArraysEqual(['a', 'b'], ['b', 'a'])   // false (order mismatch)
 *
 * @param left - First array to compare (not mutated).
 * @param right - Second array to compare (not mutated).
 */
export const areStringArraysEqual = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>
): boolean => {
  // Fast path: identical reference (includes both empty with same ref)
  if (left === right) {
    return true;
  }

  // Length check: arrays of different sizes cannot be equal
  if (left.length !== right.length) {
    return false;
  }

  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) {
      return false;
    }
  }

  return true;
};

/**
 * Extract string values and deduplicate by keeping only the first occurrence of each.
 *
 * Performs two operations on `values`:
 * 1. Filters input to keep only string values (non-strings are excluded).
 * 2. Removes duplicate strings, keeping only the first occurrence of each.
 *
 * Key behaviors:
 * 1. Type filtering: Non-string values are silently excluded from the result.
 * 2. First occurrence wins: When duplicate strings exist, only the earliest (leftmost)
 *    instance is retained.
 * 3. Order preservation: The relative order of first occurrences matches the original
 *    input sequence.
 *
 * Example:
 * // Initial: acc = { order: [], lookup: Set() }
 * // Input:   values = ['a', 123, 'b', 'a', null, 'c']
 * // Process:
 * //   - Index 0: 'a' → keep (string, new) → order: ['a'], lookup: Set(['a'])
 * //   - Index 1: 123 → skip (not a string)
 * //   - Index 2: 'b' → keep (string, new) → order: ['a', 'b'], lookup: Set(['a', 'b'])
 * //   - Index 3: 'a' → skip (duplicate, first was at index 0)
 * //   - Index 4: null → skip (not a string)
 * //   - Index 5: 'c' → keep (string, new) → order: ['a', 'b', 'c'], lookup: Set(['a', 'b', 'c'])
 * // Final:   ['a', 'b', 'c']
 *
 * @param values - Array of unknown values to filter and deduplicate (not mutated).
 */
export const dedupeStringArray = (values: ReadonlyArray<unknown>): string[] => {
  const acc: OrderedSetAccumulator<string> = { order: [], lookup: new Set() };

  for (const value of values) {
    if (typeof value !== 'string' || acc.lookup.has(value)) {
      continue;
    }
    acc.lookup.add(value);
    acc.order.push(value);
  }

  return acc.order;
};
