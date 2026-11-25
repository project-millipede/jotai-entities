import { createGraphSeedPayload } from '../shared/graph-seed';
import type {
  SeedGraphAdapter,
  SeedGraphPayload
} from '../shared/graph-schema';

/**
 * Canonical normalized payload used by reactivity tests.
 *
 * A fresh object is created per call to avoid accidental shared mutation
 * between scenarios.
 */
export const createSeedPayload = (): SeedGraphPayload => {
  return createGraphSeedPayload();
};

/**
 * Seeds the adapter graph with the canonical payload.
 */
export const seedGraph = (adapter: SeedGraphAdapter): void => {
  adapter.ingest.normalized(createSeedPayload());
};
