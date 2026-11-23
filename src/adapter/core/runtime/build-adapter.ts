/**
 * Main orchestrator for building the graph adapter.
 *
 * Assembles all runtime components (selectors, ingest, query, CRUD, relationOps, debug)
 * into a cohesive GraphAdapterHandle ready for use.
 */

import { createAdapterRegistry } from '../../common/atom-graph-registry';
import { getValueAtPath } from '../../common/entity-store';
import type { AdapterMutationEvent } from '../../common/types';
import type { GraphAdapterHandle, GraphBucketMap } from '../types';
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
  BuildGraphRuntimeInput
} from './types';

const buildGraphRuntime = <TBuckets extends GraphBucketMap>({
  store,
  options
}: BuildGraphRuntimeInput<TBuckets>): BuildGraphRuntimeOutput<TBuckets> => {
  const registry = createAdapterRegistry(options);
  const selectors = buildSelectors<TBuckets>(registry);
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
    ingestNormalizedPayload: ingest.normalized,
    selectors
  };

  return {
    runtime,
    debug,
    writePrimitives
  };
};

export function buildGraphAdapter<TBuckets extends GraphBucketMap>(
  input: BuildGraphRuntimeInput<TBuckets>
): GraphAdapterHandle<TBuckets> {
  const runtimeBuild = buildGraphRuntime<TBuckets>({
    store: input.store,
    options: input.options
  });

  const { runtime, debug, writePrimitives } = runtimeBuild;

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
    if (!Array.isArray(fallbackPathValue)) {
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
    writePrimitives
  });

  return {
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
}
