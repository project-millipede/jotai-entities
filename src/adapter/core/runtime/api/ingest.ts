/**
 * Ingest API for the graph adapter.
 *
 * Provides normalized payload ingestion with mutation event emission and timing.
 * Handles the initial data loading flow into the graph adapter.
 */

import {
  ingestNormalizedPayload as ingestNormalizedPayloadOperation,
  type GraphWriteContext
} from '../../../common/normalizer-core-adapter';
import type {
  AdapterMutationEvent,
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

/**
 * Builds the ingest entry point of an adapter.
 *
 * 1. One function does the work: it stores the payload through the ingest
 *    rule, then emits one `ingest` event.
 * 2. That function is returned twice: as `api.normalized`, typed for the
 *    public handle, and as `ingestPayload`, typed for any payload shape (see
 *    `IngestPayloadFn`).
 * 3. The event names the buckets of the payload and how long the write took.
 *    It is emitted for every ingest, also when nothing changed.
 *
 * @param input - What the entry point is built from.
 * @param input.writeContext - The store port, the schema's relations and the
 *   options, handed to the ingest rule.
 * @param input.emitMutation - Called once per ingest with its event.
 * @returns The public ingest API and the loosely typed entry point.
 *
 * @example
 * const { api } = buildIngest({
 *   writeContext,
 *   emitMutation: event => events.push(event)
 * });
 *
 * api.normalized({
 *   entities: { posts: { p1: { id: 'p1', title: 'Post 1' } } },
 *   result: ['p1']
 * });
 * // events: [{ kind: 'ingest', bucketKeys: ['posts'], startedAtMs, endedAtMs, durationMs }]
 */
const buildIngest = (input: {
  writeContext: GraphWriteContext;
  emitMutation: (event: AdapterMutationEvent) => void;
}): { api: GraphAdapterIngestApi; ingestPayload: IngestPayloadFn } => {
  const { writeContext, emitMutation } = input;

  const ingestPayload: IngestPayloadFn = payload => {
    const startedAtMs = getCurrentTimeMs();
    ingestNormalizedPayloadOperation(writeContext, payload);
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
