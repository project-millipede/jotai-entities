import type { AdapterStore } from '../common/types';
import { buildGraphAdapter } from './runtime';
import type {
  GraphAdapterHandle,
  GraphBucketMap,
  GraphAdapterOptions
} from './types';

/**
 * Create a stable graph adapter handle.
 * The returned handle has fixed sections:
 * - ingest
 * - query
 * - selectors
 * - crud
 * - debug
 */
export function createGraphAdapter<TBuckets extends GraphBucketMap = GraphBucketMap>(
  store: AdapterStore,
  options?: GraphAdapterOptions
): GraphAdapterHandle<TBuckets> {
  return buildGraphAdapter<TBuckets>({ store, options });
}

export * from './types';
export * from './schema-bound';
export * from '../common/crud-utils';
