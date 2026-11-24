/**
 * Ingest API for the graph adapter.
 *
 * Provides normalized payload ingestion with mutation event emission and timing.
 * Handles the initial data loading flow into the graph adapter.
 */

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import { ingestNormalizedPayload as ingestNormalizedPayloadOperation } from '../../../common/normalizer-core-adapter';
import type {
  AdapterMutationEvent,
  AdapterStore,
  IngestPayload
} from '../../../common/types';
import { ADAPTER_MUTATION_KIND as mutationKind } from '../../../common/types';
import type { GraphAdapterIngestApi } from '../../types';
import { getCurrentTimeMs } from '../utils';

/**
 * Ingest entry point that takes any payload shape ingest can process.
 *
 * The public `ingest.normalized` is this same function with a narrower
 * parameter type. Wrappers that produce payloads typed from a schema call this
 * one directly, because such a payload cannot be shown to match a bucket map
 * at compile time (and does not need to: see `IngestPayload`).
 */
type IngestPayloadFn = (payload: IngestPayload) => void;

const buildIngest = (input: {
  store: AdapterStore;
  registry: ReturnType<typeof createAdapterRegistry>;
  emitMutation: (event: AdapterMutationEvent) => void;
}): { api: GraphAdapterIngestApi; ingestPayload: IngestPayloadFn } => {
  const { store, registry, emitMutation } = input;

  const ingestPayload: IngestPayloadFn = payload => {
    const startedAtMs = getCurrentTimeMs();
    ingestNormalizedPayloadOperation(store, registry, payload);
    const endedAtMs = getCurrentTimeMs();
    const durationMs = endedAtMs - startedAtMs;

    emitMutation({
      kind: mutationKind.INGEST,
      bucketKeys: Object.keys(payload.entities),
      startedAtMs,
      endedAtMs,
      durationMs
    });
  };

  return {
    api: { normalized: ingestPayload },
    ingestPayload
  };
};

export { buildIngest };
export type { IngestPayloadFn };
