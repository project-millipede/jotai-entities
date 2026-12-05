/**
 * Shared utility functions for the graph adapter runtime.
 *
 * Provides the entity existence check used across the runtime layer.
 */

import type { GraphBucketMap, GraphBucketKey } from '../types';
import type { ReadEntityFn } from './types';

const hasTargetEntity = <
  TBuckets extends GraphBucketMap,
  K extends GraphBucketKey<TBuckets>
>(
  readEntity: ReadEntityFn<TBuckets>,
  input: { bucketKey: K; id: string }
): boolean => {
  return readEntity(input) !== undefined;
};

export { hasTargetEntity };
