/**
 * Internal type definitions for the graph adapter runtime.
 *
 * This module contains type-level contracts for write primitives, entity reading,
 * and runtime construction inputs/outputs used by the adapter runtime layer.
 */

import type {
  AdapterStore,
  BucketKey,
  DeleteEntityPatch,
  EntityMergePatch
} from '../../common/types';
import type {
  GraphAdapterDebug,
  GraphBucketMap,
  GraphBucketKey,
  GraphAdapterOptions,
  GraphAdapterRuntime,
  GraphRelationIdsInput,
  GraphRelationOpsPatch
} from '../types';

type GraphAdapterWritePrimitives<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = {
  applyEntityMergePatch: <K extends BucketKey<TBuckets>>(
    patch: EntityMergePatch<TBuckets, K>
  ) => boolean;
  applyRelationOps: <K extends BucketKey<TBuckets>>(
    patch: GraphRelationOpsPatch<TBuckets, K>
  ) => boolean;
  deleteEntity: <K extends BucketKey<TBuckets>>(
    patch: DeleteEntityPatch<TBuckets, K>
  ) => boolean;
};

type ReadEntityInput<TBuckets extends GraphBucketMap = GraphBucketMap> = {
  bucketKey: GraphBucketKey<TBuckets>;
  id: string;
};

type ReadEntityFn<TBuckets extends GraphBucketMap = GraphBucketMap> = <
  K extends GraphBucketKey<TBuckets>
>(
  input: ReadEntityInput<TBuckets> & { bucketKey: K }
) => TBuckets[K] | undefined;

type ReadRelationIdsFn<TBuckets extends GraphBucketMap = GraphBucketMap> = <
  K extends GraphBucketKey<TBuckets>
>(
  input: GraphRelationIdsInput<TBuckets, K>
) => string[];

type RuntimeView<TBuckets extends GraphBucketMap = GraphBucketMap> =
  GraphAdapterRuntime<TBuckets>;

type BuildGraphRuntimeOutput<TBuckets extends GraphBucketMap> = {
  runtime: GraphAdapterRuntime<TBuckets>;
  debug: GraphAdapterDebug<TBuckets>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
};

type BuildGraphRuntimeInput<TBuckets extends GraphBucketMap> = {
  store: AdapterStore;
  options?: GraphAdapterOptions;
};

export type {
  GraphAdapterWritePrimitives,
  ReadEntityInput,
  ReadEntityFn,
  ReadRelationIdsFn,
  RuntimeView,
  BuildGraphRuntimeOutput,
  BuildGraphRuntimeInput
};
