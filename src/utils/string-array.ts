import type { OrderedSetAccumulator } from '../types';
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
 * Removes duplicates from a list of strings, keeping the first occurrence of
 * each.
 *
 * 1. First occurrence wins: of equal strings only the leftmost stays.
 * 2. Order is kept: the result lists the first occurrences in the order of
 *    the input.
 * 3. The values are not checked. The parameter type takes strings only, so a
 *    caller that holds unchecked data has to check it first and decide what a
 *    value that is not a string means. Nothing is dropped here.
 *
 * @param values - The strings to remove duplicates from (not mutated).
 * @returns A new array without duplicates.
 *
 * @example
 * dedupeStringArray(['a', 'b', 'a', 'c', 'b']);
 * // => ['a', 'b', 'c']
 */
export const dedupeStringArray = (values: ReadonlyArray<string>): string[] => {
  const acc: OrderedSetAccumulator<string> = { order: [], lookup: new Set() };

  for (const value of values) {
    if (acc.lookup.has(value)) {
      continue;
    }
    acc.lookup.add(value);
    acc.order.push(value);
  }

  return acc.order;
};
