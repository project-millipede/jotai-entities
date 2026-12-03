/**
 * Ingest API for the graph adapter.
 *
 * Provides normalized payload ingestion with mutation event emission and timing.
 * Handles the initial data loading flow into the graph adapter.
 */

import type { Atom } from 'jotai/vanilla';
import {
  ingestNormalizedPayload as ingestNormalizedPayloadOperation,
  type GraphWriteContext
} from '../../../common/normalizer-core-adapter';
import type {
  AdapterMutationEvent,
  IngestPayload
} from '../../../common/types';
import { ADAPTER_MUTATION_KIND as mutationKind } from '../../../common/types';
import type { IngestedPayload } from '../../schema-bound';
import { getCurrentTimeMs } from '../utils';

/**
 * Ingest entry point that takes any payload shape ingest can process, and
 * hands the payload back with the atom of the adapter's result (see
 * `IngestedPayload`).
 *
 * The public `ingest.normalized` is this same function with a narrower
 * parameter type. The adapters of a schema hand this one out directly,
 * because a payload typed from a schema cannot be shown to match a bucket map
 * at compile time (and does not need to: see `IngestPayload`).
 */
type IngestPayloadFn<TResult = unknown> = <TPayload extends IngestPayload>(
  payload: TPayload
) => IngestedPayload<TPayload, TResult>;

/**
 * Builds the ingest entry point of an adapter.
 *
 * 1. One function does the work: it stores the payload through the ingest
 *    rule, then emits one `ingest` event.
 * 2. It hands the payload back with `resultAtom` added (see
 *    `IngestPayloadFn`).
 * 3. The event names the buckets of the payload and how long the write took.
 *    It is emitted for every ingest, also when nothing changed.
 *
 * @param input - What the entry point is built from.
 * @param input.writeContext - The store port, the schema's relations and the
 *   options, handed to the ingest rule.
 * @param input.emitMutation - Called once per ingest with its event.
 * @param input.resultAtom - The atom of the adapter's result, handed back
 *   with every payload.
 * @returns The ingest entry point.
 *
 * @example
 * const ingestPayload = buildIngest({
 *   writeContext,
 *   emitMutation: event => events.push(event),
 *   resultAtom: selectors.resultAtom
 * });
 *
 * ingestPayload({
 *   entities: { posts: { p1: { id: 'p1', title: 'Post 1' } } },
 *   result: ['p1']
 * });
 * // => { entities: { posts: { p1: {...} } }, result: ['p1'], resultAtom }
 * // events: [{ kind: 'ingest', bucketKeys: ['posts'], startedAtMs, endedAtMs, durationMs }]
 */
const buildIngest = <TResult>(input: {
  writeContext: GraphWriteContext;
  emitMutation: (event: AdapterMutationEvent) => void;
  resultAtom: Atom<TResult | undefined>;
}): IngestPayloadFn<TResult> => {
  const { writeContext, emitMutation, resultAtom } = input;

  const ingestPayload: IngestPayloadFn<TResult> = payload => {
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

    return { ...payload, resultAtom };
  };

  return ingestPayload;
};

export { buildIngest };
export type { IngestPayloadFn };
