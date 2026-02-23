/**
 * Ingest API for the graph adapter.
 *
 * Provides normalized payload ingestion with mutation event emission and timing.
 * Handles the initial data loading flow into the graph adapter.
 */

import { createAdapterRegistry } from '../../../common/atom-graph-registry';
import { ingestNormalizedPayload as ingestNormalizedPayloadOperation } from '../../../common/normalizer-core-adapter';
import type { AdapterMutationEvent, AdapterStore } from '../../../common/types';
import { ADAPTER_MUTATION_KIND as mutationKind } from '../../../common/types';
import type { GraphBucketMap, GraphAdapterIngestApi } from '../../types';
import { stringKeysOf } from '../../../../utils/type-utils';
import { getCurrentTimeMs } from '../utils';

const buildIngest = <TBuckets extends GraphBucketMap>(input: {
  store: AdapterStore;
  registry: ReturnType<typeof createAdapterRegistry>;
  emitMutation: (event: AdapterMutationEvent) => void;
}): GraphAdapterIngestApi<TBuckets> => {
  const { store, registry, emitMutation } = input;

  return {
    normalized: payload => {
      const startedAtMs = getCurrentTimeMs();
      ingestNormalizedPayloadOperation(store, registry, payload);
      const endedAtMs = getCurrentTimeMs();
      const durationMs = endedAtMs - startedAtMs;

      emitMutation({
        kind: mutationKind.INGEST,
        bucketKeys: stringKeysOf(payload.entities),
        startedAtMs,
        endedAtMs,
        durationMs
      });
    }
  };
};

export { buildIngest };
