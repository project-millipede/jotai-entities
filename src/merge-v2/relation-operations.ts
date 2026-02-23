import { type OrderedSetAccumulator } from '../types';

/**
 * Execute the removal phase of the ID array operation.
 *
 * Performs two filtering operations on `existingIds`, populating `acc`:
 * 1. Excludes any ID present in `idsToRemove`.
 * 2. Removes duplicate IDs, keeping only the first occurrence of each.
 *
 * Key behaviors:
 * 1. First occurrence wins:
 *    When duplicate IDs exist in the input, only the earliest (leftmost)
 *    instance is retained.
 * 2. Order preservation:
 *    The relative order of first occurrences matches the original `existingIds`
 *    sequence.
 *
 * Example:
 * // Initial: acc = { order: [], lookup: Set() }
 * // Input:   existingIds = ['a', 'b', 'a', 'c'], idsToRemove = Set(['c'])
 * // Process:
 * //   - Index 0: 'a' → keep (new) → order: ['a'], lookup: Set(['a'])
 * //   - Index 1: 'b' → keep (new) → order: ['a', 'b'], lookup: Set(['a', 'b'])
 * //   - Index 2: 'a' → skip (duplicate, first was at index 0)
 * //   - Index 3: 'c' → skip (listed in idsToRemove)
 * // Final:   acc.order = ['a', 'b'], acc.lookup = Set(['a', 'b'])
 *
 * @template T - Type of the ID elements (e.g., string, number, symbol).
 * @param acc - Accumulator to populate (mutated in place).
 * @param existingIds - Source array of IDs to filter (not mutated).
 * @param idsToRemove - Set of IDs to exclude (not mutated).
 */
const executeRemovePhase = <T>(
  acc: OrderedSetAccumulator<T>,
  existingIds: ReadonlyArray<T>,
  idsToRemove: ReadonlySet<T>
): void => {
  for (const id of existingIds) {
    if (idsToRemove.has(id) || acc.lookup.has(id)) {
      continue;
    }
    acc.lookup.add(id);
    acc.order.push(id);
  }
};

/**
 * Execute the add phase of the ID array operation.
 *
 * Appends unique IDs from `additions` to `acc`, skipping any ID already
 * present in `acc.lookup`.
 *
 * Key behaviors:
 * 1. Uniqueness guarding:
 *    Only IDs not already tracked in `acc.lookup` are appended.
 * 2. Order preservation:
 *    New IDs are appended in the order they appear in `additions`.
 *
 * Example:
 * // Initial: acc = { order: ['a', 'b'], lookup: Set(['a', 'b']) }
 * // Input:   additions = ['b', 'c', 'd']
 * // Process:
 * //   - 'b' → skip (already in lookup)
 * //   - 'c' → keep → order: ['a', 'b', 'c'], lookup: Set(['a', 'b', 'c'])
 * //   - 'd' → keep → order: ['a', 'b', 'c', 'd'], lookup: Set(['a', 'b', 'c', 'd'])
 * // Final:   acc.order = ['a', 'b', 'c', 'd']
 *
 * @template T - Type of the ID elements (e.g., string, number, symbol).
 * @param acc - Accumulator to extend (mutated in place).
 * @param additions - Array of IDs to append (not mutated).
 */
const executeAddPhase = <T>(
  acc: OrderedSetAccumulator<T>,
  additions: ReadonlyArray<T>
): void => {
  for (const id of additions) {
    if (acc.lookup.has(id)) {
      continue;
    }
    acc.lookup.add(id);
    acc.order.push(id);
  }
};

/**
 * Apply relation-id operations to an existing id list.
 *
 * Two-phase pipeline:
 * 1) Remove phase: drop existing ids listed in `remove` and deduplicate.
 * 2) Add phase: append ids from `add` if they are not already present.
 *
 * Intent:
 * - Keep existing retained ids in their current order.
 * - Append newly introduced ids in incoming add order.
 * - Preserve uniqueness in the final array.
 *
 * Note:
 * - If an id appears in both `remove` and `add`, it is removed first and then
 *   re-added at the end during the add phase.
 */
export const applyIdArrayOperations = <T>(
  existingIds: ReadonlyArray<T>,
  operations: { remove?: ReadonlyArray<T>; add?: ReadonlyArray<T> }
): T[] => {
  // Initialize empty accumulator
  const acc: OrderedSetAccumulator<T> = { order: [], lookup: new Set() };

  // Phase 1: Remove and deduplicate existing
  executeRemovePhase(acc, existingIds, new Set(operations.remove ?? []));

  // Phase 2: Append new unique IDs
  executeAddPhase(acc, operations.add ?? []);

  // Extract final result
  return acc.order;
};
