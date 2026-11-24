/**
 * Reactive atom selectors API for the graph adapter.
 *
 * Provides selector atoms for reactive reads of entities, buckets, and relations.
 * These atoms can be used with Jotai's get() to register reactive dependencies.
 */

import type { GraphAtomSelectors } from '../../types';

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import { createGraphSelectors } from '../../selectors';

const buildSelectors = (
  registry: ReturnType<typeof createAdapterRegistry>
): GraphAtomSelectors => {
  return createGraphSelectors(registry);
};

export { buildSelectors };
