/**
 * Internal type definitions for the graph adapter runtime.
 *
 * This module contains type-level contracts for write primitives, entity reading,
 * and runtime construction inputs/outputs used by the adapter runtime layer.
 */

import type { RelationResolver } from '../../common/schema-relations';
import type {
  AdapterStore,
  BucketKey,
  DeleteEntityPatch,
  EntityMergePatch
} from '../../common/types';
import type { IngestPayloadFn } from './api/ingest';
import type {
  GraphAdapterDebug,
  GraphAdapterHandle,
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

type RuntimeView<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = GraphAdapterRuntime<TBuckets, TResult>;

type BuildGraphRuntimeOutput<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  runtime: GraphAdapterRuntime<TBuckets, TResult>;
  debug: GraphAdapterDebug<TBuckets>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
  ingestPayload: IngestPayloadFn;
  isListRelationPath: IsListRelationPathFn;
};

/**
 * Whether `relationPath` may be used as a list relation of `bucketKey`.
 *
 * Bound to a schema: only the paths that schema declares as lists of entities.
 * Not bound: any path, because without a schema nothing rules one out.
 */
type IsListRelationPathFn = (bucketKey: string, relationPath: string) => boolean;

/**
 * A graph adapter handle together with its loosely typed ingest entry point.
 * Internal: used by the schema-bound wrappers, never returned to consumers.
 */
type GraphAdapterWithIngest<
  TBuckets extends GraphBucketMap,
  TResult = unknown
> = {
  graph: GraphAdapterHandle<TBuckets, TResult>;
  ingestPayload: IngestPayloadFn;
};

type BuildGraphRuntimeInput = {
  store: AdapterStore;
  options?: GraphAdapterOptions;
  /** Set by the schema-bound wrappers. See `AdapterRegistry.relationResolver`. */
  relationResolver?: RelationResolver;
};

export type {
  GraphAdapterWritePrimitives,
  ReadEntityInput,
  ReadEntityFn,
  ReadRelationIdsFn,
  RuntimeView,
  BuildGraphRuntimeOutput,
  BuildGraphRuntimeInput,
  GraphAdapterWithIngest,
  IsListRelationPathFn
};
