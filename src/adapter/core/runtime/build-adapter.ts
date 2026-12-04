/**
 * Main orchestrator for building the graph adapter.
 *
 * Assembles all runtime components (selectors, ingest, query, CRUD, relationOps, debug)
 * into a cohesive GraphAdapterHandle ready for use.
 */

import { createAdapterRegistry } from '../../common/atom-graph-registry';
import { getValueAtPath } from '../../common/entity-store';
import {
  assertDeclaredLists,
  assertKnownBucket,
  assertRecordId
} from '../../common/input-rules';
import { createJotaiGraphStore } from '../../common/jotai-graph-store';
import type { GraphWriteContext } from '../../common/normalizer-core-adapter';
import { declaredListRelationPaths } from '../../common/schema-relations';
import { assertEntityId } from '../../../normalizer/utils';
import type { AdapterMutationEvent } from '../../common/types';
import type { GraphAdapterHandle, GraphBucketMap } from '../types';
import {
  dedupeStringArray,
  isStringArray
} from '../../../utils/string-array';
import { buildWritePrimitives } from './write-primitives';
import {
  buildSelectors,
  buildIngest,
  buildQuery,
  buildCrud,
  buildRelationOps,
  buildDebug
} from './api';
import type {
  AssertEntityRecordFn,
  AssertEntityRefFn,
  ReadEntityFn,
  ReadRelationIdsFn,
  BuildGraphRuntimeOutput,
  BuildGraphRuntimeInput,
  GraphAdapterWithIngest,
  IsListRelationPathFn
} from './types';

/**
 * THE BOUNDARY between the runtime and the caller's types.
 *
 * Everything this function builds is string-keyed: the registry holds plain
 * entity records under plain bucket names, and `result` is whatever the last
 * payload carried. `TBuckets` and `TResult` are the caller's description of
 * that content. They exist only at compile time, so no check at runtime could
 * confirm them.
 *
 * The function is therefore declared twice. The overload is what the rest of
 * the adapter sees; the implementation signature, typed with the default
 * (string-keyed) bucket map, is what the body is checked against. This is the
 * single place where the adapter's bucket and result types are asserted
 * instead of derived. Nothing below it needs a cast.
 *
 * What it builds, in the order of the body:
 *
 * 1. The Jotai side: a registry, and the store port on top of it.
 * 2. The write context: that port, the schema's relations and the options.
 *    It is all the write rules get.
 * 3. The read side: the selectors and the debug API, built on the registry.
 * 4. The write primitives and the ingest entry point, built on the write
 *    context.
 *
 * @param input - The Jotai store, the adapter options and the relations the
 *   bound schema declares.
 * @returns The runtime (store, selectors, the atoms for the bucket list and
 *   the last result), the debug API, the write primitives, the ingest entry
 *   point and the check for declared list-relation paths.
 *
 * @example
 * const { writePrimitives, ingestPayload } = buildGraphRuntime<Buckets, Result>({
 *   store: createStore(),
 *   options: undefined,
 *   relationResolver: createRelationResolver([postSchema])
 * });
 */
function buildGraphRuntime<TBuckets extends GraphBucketMap, TResult>(
  input: BuildGraphRuntimeInput
): BuildGraphRuntimeOutput<TBuckets, TResult>;
function buildGraphRuntime({
  store,
  options,
  relationResolver
}: BuildGraphRuntimeInput): BuildGraphRuntimeOutput {
  // The Jotai side: where values are kept. The write rules reach it only as
  // a store port; the schema and the options stay with the rules.
  const registry = createAdapterRegistry();
  const writeContext: GraphWriteContext = {
    store: createJotaiGraphStore(store, registry),
    relationResolver,
    options
  };

  const isListRelationPath: IsListRelationPathFn = (bucketKey, relationPath) => {
    return declaredListRelationPaths(relationResolver, bucketKey).includes(
      relationPath
    );
  };
  const selectors = buildSelectors(registry, relationResolver);
  const debug = buildDebug({ store, registry, selectors });

  const emitMutation = (event: AdapterMutationEvent): void => {
    options?.onMutation?.(event);
  };

  const writePrimitives = buildWritePrimitives({ writeContext, emitMutation });

  const ingestPayload = buildIngest({
    writeContext,
    emitMutation,
    resultAtom: selectors.resultAtom
  });

  const runtime = {
    store,
    entityTypeKeysAtom: selectors.bucketKeysAtom,
    resultAtom: registry.rootResultAtom,
    selectors
  };

  return {
    runtime,
    debug,
    writePrimitives,
    ingestPayload,
    isListRelationPath
  };
}

/**
 * Builds the adapter handle and, next to it, the ingest entry point.
 * Internal: the adapters of a schema hand the entry point out as
 * `ingestPayload`, under the payload type of their schema. The handle itself
 * has no ingest.
 */
export function buildGraphAdapterWithIngest<
  TBuckets extends GraphBucketMap,
  TResult = unknown
>(input: BuildGraphRuntimeInput): GraphAdapterWithIngest<TBuckets, TResult> {
  const runtimeBuild = buildGraphRuntime<TBuckets, TResult>({
    store: input.store,
    options: input.options,
    relationResolver: input.relationResolver
  });

  const { runtime, debug, writePrimitives, ingestPayload, isListRelationPath } =
    runtimeBuild;

  /**
   * Internal imperative entity snapshot reader.
   * Do not use this helper in selector derivations (`get(...)` paths).
   */
  const readEntity: ReadEntityFn<TBuckets> = input => {
    return runtime.store.get(
      runtime.selectors.entityAtom(input.bucketKey, input.id)
    );
  };

  /**
   * Internal imperative relation-id snapshot reader.
   * Selector consumers must read `relationIdListAtom` directly to keep
   * reactive dependencies narrow and predictable.
   */
  const readRelationIds: ReadRelationIdsFn<TBuckets> = (input): string[] => {
    // A field the schema does not declare as a list relation has no relation
    // ids, even if it happens to hold an array of strings.
    if (!isListRelationPath(input.bucketKey, input.relationPath)) {
      return [];
    }

    const relationIds = runtime.store.get(
      runtime.selectors.relationIdListAtom(
        input.bucketKey,
        input.id,
        input.relationPath
      )
    );

    if (Array.isArray(relationIds)) {
      return relationIds;
    }

    const entity = readEntity(input);
    if (!entity) {
      return [];
    }

    const fallbackPathValue = getValueAtPath(entity, input.relationPath);
    if (!isStringArray(fallbackPathValue)) {
      return [];
    }

    return dedupeStringArray(fallbackPathValue);
  };

  // The check every CRUD and relation operation runs first.
  const assertEntityRef: AssertEntityRefFn = (bucketKey, id) => {
    assertKnownBucket(input.relationResolver, bucketKey);
    assertEntityId(bucketKey, id);
  };

  // The check every CRUD write runs on its record, right after
  // `assertEntityRef`.
  const assertEntityRecord: AssertEntityRecordFn = (bucketKey, id, record) => {
    assertRecordId(bucketKey, id, record);
    assertDeclaredLists(
      bucketKey,
      record,
      declaredListRelationPaths(input.relationResolver, bucketKey)
    );
  };

  const crud = buildCrud({
    readEntity,
    writePrimitives,
    assertEntityRef,
    assertEntityRecord
  });

  const query = buildQuery({
    runtime,
    readEntity,
    readRelationIds
  });

  const relationOps = buildRelationOps({
    readEntity,
    writePrimitives,
    isListRelationPath,
    assertEntityRef
  });

  const graph: GraphAdapterHandle<TBuckets, TResult> = {
    store: runtime.store,
    query,
    selectors: runtime.selectors,
    crud,
    relationOps,
    debug
  };

  return { graph, ingestPayload };
}
