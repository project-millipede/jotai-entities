/**
 * Shared utility functions for the graph adapter runtime.
 *
 * Provides helper utilities for timing operations and entity existence checks
 * used across the runtime layer.
 */

import type { GraphBucketMap, GraphBucketKey } from '../types';
import type { ReadEntityFn } from './types';

const getCurrentTimeMs = (): number => {
  if (
    typeof globalThis.performance !== 'undefined' &&
    typeof globalThis.performance.now === 'function'
  ) {
    return globalThis.performance.now();
  }

  return Date.now();
};

const hasTargetEntity = <
  TBuckets extends GraphBucketMap,
  K extends GraphBucketKey<TBuckets>
>(
  readEntity: ReadEntityFn<TBuckets>,
  input: { bucketKey: K; id: string }
): boolean => {
  return readEntity(input) !== undefined;
};

export { getCurrentTimeMs, hasTargetEntity };
