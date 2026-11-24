/**
 * Main orchestrator for building the graph adapter.
 *
 * Assembles all runtime components (selectors, ingest, query, CRUD, relationOps, debug)
 * into a cohesive GraphAdapterHandle ready for use.
 */

import { createAdapterRegistry } from '../../common/atom-graph-registry';
import { getValueAtPath } from '../../common/entity-store';
import { declaredListRelationPaths } from '../../common/schema-relations';
import type { AdapterMutationEvent } from '../../common/types';
import type { GraphAdapterHandle, GraphBucketMap } from '../types';
import { isArray } from '../../../utils/guards';
import { dedupeStringArray } from '../../../utils/string-array';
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
 */
function buildGraphRuntime<TBuckets extends GraphBucketMap, TResult>(
  input: BuildGraphRuntimeInput
): BuildGraphRuntimeOutput<TBuckets, TResult>;
function buildGraphRuntime({
  store,
  options,
  relationResolver
}: BuildGraphRuntimeInput): BuildGraphRuntimeOutput {
  const registry = createAdapterRegistry(options, relationResolver);

  const isListRelationPath: IsListRelationPathFn = (bucketKey, relationPath) => {
    const declaredPaths = declaredListRelationPaths(relationResolver, bucketKey);
    return declaredPaths === undefined || declaredPaths.includes(relationPath);
  };
  const selectors = buildSelectors(registry);
  const debug = buildDebug({ store, registry, selectors });

  const emitMutation = (event: AdapterMutationEvent): void => {
    options?.onMutation?.(event);
  };

  const writePrimitives = buildWritePrimitives({
    store,
    registry,
    emitMutation
  });

  const ingest = buildIngest({ store, registry, emitMutation });

  const runtime = {
    store,
    entityTypeKeysAtom: registry.entityTypeKeysAtom,
    resultAtom: registry.rootResultAtom,
    ingestNormalizedPayload: ingest.api.normalized,
    selectors
  };

  return {
    runtime,
    debug,
    writePrimitives,
    ingestPayload: ingest.ingestPayload,
    isListRelationPath
  };
}

export function buildGraphAdapter<
  TBuckets extends GraphBucketMap,
  TResult = unknown
>(input: BuildGraphRuntimeInput): GraphAdapterHandle<TBuckets, TResult> {
  return buildGraphAdapterWithIngest<TBuckets, TResult>(input).graph;
}

/**
 * Builds the adapter handle and also returns its loosely typed ingest entry
 * point. Internal: the schema-bound wrappers need the latter to hand over
 * payloads that are typed from a schema instead of from a bucket map.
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
    if (!isArray(fallbackPathValue)) {
      return [];
    }

    return dedupeStringArray(fallbackPathValue);
  };

  const crud = buildCrud({
    readEntity,
    writePrimitives
  });

  const query = buildQuery({
    runtime,
    readEntity,
    readRelationIds
  });

  const relationOps = buildRelationOps({
    readEntity,
    writePrimitives,
    isListRelationPath
  });

  const graph: GraphAdapterHandle<TBuckets, TResult> = {
    store: runtime.store,
    ingest: {
      normalized: runtime.ingestNormalizedPayload
    },
    query,
    selectors: runtime.selectors,
    crud,
    relationOps,
    debug
  };

  return { graph, ingestPayload };
}
