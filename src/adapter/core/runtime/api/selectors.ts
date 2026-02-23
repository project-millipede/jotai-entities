/**
 * Reactive atom selectors API for the graph adapter.
 *
 * Provides selector atoms for reactive reads of entities, buckets, and relations.
 * These atoms can be used with Jotai's get() to register reactive dependencies.
 */

import type { EntityBucketMap } from '../../../common/types';
import type { GraphAtomSelectors } from '../../types';

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import { createGraphSelectors } from '../../selectors';

const buildSelectors = <TBuckets extends EntityBucketMap>(
  registry: ReturnType<typeof createAdapterRegistry>
): GraphAtomSelectors<TBuckets> => {
  return createGraphSelectors<TBuckets>(registry);
};

export { buildSelectors };
