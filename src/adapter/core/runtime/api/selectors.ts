/**
 * Reactive atom selectors API for the graph adapter.
 *
 * Provides selector atoms for reactive reads of entities, buckets, and relations.
 * These atoms can be used with Jotai's get() to register reactive dependencies.
 */

import type { GraphSelectors } from '../../types';

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import type { RelationResolver } from '../../../common/schema-relations';
import { createLinkedSelectors } from '../../linked-selectors';
import { createGraphSelectors } from '../../selectors';

/**
 * Builds every selector of one adapter.
 *
 * 1. The slice selectors read the registry and nothing else.
 * 2. The selector of linked entities is built on top of them, and reads
 *    the plan of the bound schema to know the relations.
 *
 * @param registry - The two root atoms of the adapter.
 * @param relationResolver - The look-up of a bucket's plan.
 * @returns The selectors of the adapter.
 *
 * @example
 * const selectors = buildSelectors(registry, createRelationResolver([post]));
 * selectors.entityAtom('posts', 'p1');       // the stored entity
 * selectors.linkedEntityAtom('posts', 'p1'); // its relations as atoms
 */
const buildSelectors = (
  registry: ReturnType<typeof createAdapterRegistry>,
  relationResolver: RelationResolver
): GraphSelectors => {
  const sliceSelectors = createGraphSelectors(registry);

  return {
    ...sliceSelectors,
    ...createLinkedSelectors(sliceSelectors, relationResolver)
  };
};

export { buildSelectors };
