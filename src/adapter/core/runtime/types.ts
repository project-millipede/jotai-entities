/**
 * Internal type definitions for the graph adapter runtime.
 *
 * This module contains type-level contracts for write primitives, entity reading,
 * and runtime construction inputs/outputs used by the adapter runtime layer.
 */

import type { RelationResolver } from '../../common/schema-relations';
import type { SchemaPlan } from '../../../normalizer/schema-plan';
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
 * Only the paths the bound schema declares as lists of entities.
 */
type IsListRelationPathFn = (bucketKey: string, relationPath: string) => boolean;

/**
 * Checks the bucket key and id an entry point was called with, and throws a
 * `TypeError` when they cannot name an entity.
 *
 * 1. The bucket is checked first, by `assertKnownBucket`: the bound schema
 *    has to describe it.
 * 2. The id is checked by `assertEntityId`: a string with content.
 * 3. It is called first, before the entry point reads or writes anything.
 *
 * @param bucketKey - The bucket the call names.
 * @param id - The value the call hands in as the id.
 * @returns Nothing.
 *
 * @example
 * assertEntityRef('posts', 'p1');   // passes
 * assertEntityRef('posts', 7);
 * // TypeError: Entity "posts": the id must be a string, got number.
 * assertEntityRef('drafts', 'd1');
 * // TypeError: Bucket "drafts": the schema does not describe this bucket.
 */
type AssertEntityRefFn = (bucketKey: string, id: unknown) => void;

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
  /** The relations the bound schema declares. See `GraphWriteContext`. */
  relationResolver: RelationResolver;
  /**
   * The plans of the bound schema, by bucket. Used to lock the definition
   * of a bucket's schema before its first entity is written.
   */
  schemaPlan: SchemaPlan;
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
  IsListRelationPathFn,
  AssertEntityRefFn
};
