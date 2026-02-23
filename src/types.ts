/**
 * Mutable accumulator for order-preserving deduplication.
 * Passed by reference through accumulation phases.
 */
export type OrderedSetAccumulator<T = string> = {
  /**
   * Ordered list of retained values (sequence matters).
   */
  order: T[];
  /**
   * Guard set for O(1) membership checks.
   */
  lookup: Set<T>;
};
