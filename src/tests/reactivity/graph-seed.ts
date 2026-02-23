import type { GraphAdapterHandle, GraphNormalizedPayload } from '../../adapter';
import { createGraphSeedPayload } from '../shared/graph-seed';

/**
 * Canonical normalized payload used by reactivity tests.
 *
 * A fresh object is created per call to avoid accidental shared mutation
 * between scenarios.
 */
export const createSeedPayload = (): GraphNormalizedPayload => {
  return createGraphSeedPayload();
};

/**
 * Seeds the adapter graph with the canonical payload.
 */
export const seedGraph = (adapter: GraphAdapterHandle): void => {
  adapter.ingest.normalized(createSeedPayload());
};
