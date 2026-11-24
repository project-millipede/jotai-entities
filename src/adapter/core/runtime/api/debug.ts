/**
 * Debug API for the graph adapter.
 *
 * Provides introspection and debugging utilities for entity atoms,
 * including listing, summarizing, verifying, and subscribing to entity changes.
 */

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import type { AdapterStore } from '../../../common/types';
import type { GraphAdapterDebug, GraphAtomSelectors } from '../../types';
import { createGraphDebugTools } from '../../debug';

const buildDebug = (input: {
  store: AdapterStore;
  registry: ReturnType<typeof createAdapterRegistry>;
  selectors: GraphAtomSelectors;
}): GraphAdapterDebug => {
  const { store, registry, selectors } = input;

  return createGraphDebugTools({ store, registry, selectors });
};

export { buildDebug };
