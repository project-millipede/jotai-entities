import type { Atom } from 'jotai/vanilla';
import { denormalize, normalize } from '../../normalizer';
import type { ValueOf } from 'type-fest';
import type {
  EntityIdType,
  EntitySchemaNode,
  EntityType,
  ExtractInputType,
  ListRelationPath,
  ListRelationPathsByBucket,
  NormalizedData,
  NormalizedEntities,
  NormalizedResult,
  SchemaNode
} from '../../normalizer';
import {
  createRelationResolver,
  type RelationDescriptor
} from '../common/schema-relations';
import type {
  AdapterStore,
  EntityRecord,
  WithRelationPaths
} from '../common/types';
import type {
  GraphAdapterHandle,
  GraphAdapterOptions,
  GraphAdapterQueryApi,
  GraphNormalizedPayload
} from './types';
import { buildGraphAdapterWithIngest } from './runtime';

/**
 * Ensures that the provided type conforms to an EntityRecord.
 * Falls back to EntityRecord if it doesn't.
 * This completely DRYs up our mapped type bucket validators!
 */
type EnsureEntityRecord<T> = T extends EntityRecord ? T : EntityRecord;

/**
 * A registry maps bucket names to entity schemas. `EntitySchemaNode` is the
 * contract every entity schema fulfils, whatever its input, key or definition.
 */
export type GraphSchemaRegistry = Record<string, EntitySchemaNode>;

export type RegistryBucketKey<TRegistry extends GraphSchemaRegistry> = Extract<
  keyof TRegistry,
  string
>;

/**
 * Derive graph bucket records from a typed entity-schema registry.
 *
 * Each registry entry key becomes one graph bucket key. The map also carries,
 * per bucket, the list relation paths its schema declares, so the relation
 * APIs of the adapter accept those paths and no others.
 */
export type GraphBucketMapFromRegistry<TRegistry extends GraphSchemaRegistry> =
  {
    [K in RegistryBucketKey<TRegistry>]: EnsureEntityRecord<
      EntityType<TRegistry[K]>
    >;
  } & WithRelationPaths<{
    [K in RegistryBucketKey<TRegistry>]: ListRelationPath<
      TRegistry[K]['definition']
    >;
  }>;

/**
 * Helper to safely extract entities from dictionaries without triggering
 * recursive generic overlaps. By isolating `Map` as a generic parameter,
 * TS doesn't try to infinitely expand the Normalizer logic here!
 */
type ExtractGraphBuckets<Map> = {
  // `keyof Map & string` fixes the ts(2536) index error natively!
  // `ValueOf` + `NonNullable` perfectly extracts the entity type from the Dictionary.
  [K in keyof Map & string]: EnsureEntityRecord<NonNullable<ValueOf<Map[K]>>>;
};

/**
 * Derive graph bucket records from a root normalizer schema.
 *
 * THE FIX: By applying the intersection directly (`Record<string, EntityRecord> & ...`),
 * TS treats the complex extraction as "lazy" while immediately acknowledging
 * that the whole type satisfies the constraints!
 * No eager conditionals means no stack depth crashes!
 */
export type GraphBucketMapFromSchema<S> = Record<string, EntityRecord> &
  ExtractGraphBuckets<NormalizedEntities<S>> &
  // List relation paths per bucket, as declared by the schema. See
  // `GraphBucketMapFromRegistry`.
  WithRelationPaths<ListRelationPathsByBucket<S>>;

/**
 * What `query.result()` holds for a schema-bound adapter: the normalized form
 * of the data the root schema describes.
 */
export type GraphResultFromSchema<S> = NormalizedResult<ExtractInputType<S>, S>;

/**
 * What `query.result()` holds for a registry-bound adapter. Every ingest, of
 * the root or of any other registered entity, stores that entity's id as the
 * current result, so it is the id type of any schema in the registry.
 */
export type GraphResultFromRegistry<TRegistry extends GraphSchemaRegistry> = {
  [K in RegistryBucketKey<TRegistry>]: EntityIdType<TRegistry[K]>;
}[RegistryBucketKey<TRegistry>];

/**
 * What an ingest of a bound adapter hands back: the normalized payload it
 * stored, together with the atom of the adapter's result.
 *
 * 1. The payload's own `result` is a snapshot: it is what this call stored.
 * 2. `resultAtom` is the atom of the result that was ingested last. It is the
 *    same atom as `graph.selectors.resultAtom`, so it keeps following later
 *    ingests, and a component can read the ids through it.
 *
 * @example
 * const { result, resultAtom } = bound.ingest([post]);
 * // result                => ['p1'], and stays ['p1']
 * // store.get(resultAtom) => ['p1'] now, the next ingest's result afterwards
 */
export type IngestedPayload<TPayload, TResult> = TPayload & {
  resultAtom: Atom<TResult | undefined>;
};

export { RELATION_KIND } from '../common/schema-relations';
export type {
  RelationDescriptor,
  RelationKind
} from '../common/schema-relations';

/**
 * Lists the relations the bound schema declares for one bucket: list relations
 * (`comments: [commentEntity]`) and single ones (`author: userEntity`).
 * Returns an empty list for a bucket the schema does not describe.
 */
export type RelationsOfFn<TBucketKey extends string = string> = (
  bucketKey: TBucketKey
) => readonly RelationDescriptor[];

export type SchemaBoundGraphAdapterInput<S extends SchemaNode> = {
  store: AdapterStore;
  schema: S;
  options?: GraphAdapterOptions;
};

export type RegistryBoundGraphAdapterInput<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
> = {
  store: AdapterStore;
  registry: TRegistry;
  rootKey: TRootKey;
  options?: GraphAdapterOptions;
};

export type SchemaBoundGraphAdapter<S extends SchemaNode> = {
  schema: S;
  graph: GraphAdapterHandle<
    GraphBucketMapFromSchema<S>,
    GraphResultFromSchema<S>
  >;
  normalize: <I extends object>(input: I) => NormalizedData<I, S>;
  denormalize: (
    input: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ) => ExtractInputType<S>;
  ingestNormalized: (
    payload: NormalizedData<ExtractInputType<S>, S>
  ) => IngestedPayload<
    NormalizedData<ExtractInputType<S>, S>,
    GraphResultFromSchema<S>
  >;
  ingest: <I extends object>(
    input: I
  ) => IngestedPayload<NormalizedData<I, S>, GraphResultFromSchema<S>>;
  relationsOf: RelationsOfFn;
};

/**
 * Registry-bound graph + normalizer wrapper.
 */
export type RegistryBoundGraphAdapter<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
> = {
  registry: TRegistry;
  rootKey: TRootKey;
  rootSchema: TRegistry[TRootKey];
  graph: GraphAdapterHandle<
    GraphBucketMapFromRegistry<TRegistry>,
    GraphResultFromRegistry<TRegistry>
  >;
  query: GraphAdapterQueryApi<
    GraphBucketMapFromRegistry<TRegistry>,
    GraphResultFromRegistry<TRegistry>
  >;
  normalize: {
    root: (
      input: ExtractInputType<TRegistry[TRootKey]>
    ) => NormalizedData<
      ExtractInputType<TRegistry[TRootKey]>,
      TRegistry[TRootKey]
    >;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: ExtractInputType<TRegistry[K]>
    ) => NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]>;
  };
  denormalize: {
    root: (
      input: NormalizedResult<
        ExtractInputType<TRegistry[TRootKey]>,
        TRegistry[TRootKey]
      >,
      entities: NormalizedEntities<TRegistry[TRootKey]>
    ) => ExtractInputType<TRegistry[TRootKey]>;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: NormalizedResult<ExtractInputType<TRegistry[K]>, TRegistry[K]>,
      entities: NormalizedEntities<TRegistry[K]>
    ) => ExtractInputType<TRegistry[K]>;
  };
  ingestNormalized: (
    payload: GraphNormalizedPayload<
      GraphBucketMapFromRegistry<TRegistry>,
      GraphResultFromRegistry<TRegistry>
    >
  ) => IngestedPayload<
    GraphNormalizedPayload<
      GraphBucketMapFromRegistry<TRegistry>,
      GraphResultFromRegistry<TRegistry>
    >,
    GraphResultFromRegistry<TRegistry>
  >;
  ingest: {
    root: (
      input: ExtractInputType<TRegistry[TRootKey]>
    ) => IngestedPayload<
      NormalizedData<
        ExtractInputType<TRegistry[TRootKey]>,
        TRegistry[TRootKey]
      >,
      GraphResultFromRegistry<TRegistry>
    >;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: ExtractInputType<TRegistry[K]>
    ) => IngestedPayload<
      NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]>,
      GraphResultFromRegistry<TRegistry>
    >;
  };
  relationsOf: RelationsOfFn<RegistryBucketKey<TRegistry>>;
};

/**
 * Compose graph runtime + normalizer against a typed entity registry.
 *
 * The registry's schemas, and every schema they reference, decide which fields
 * of an entity are relations. See `../common/schema-relations`.
 */
export function createRegistryBoundGraphAdapter<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
>(
  input: RegistryBoundGraphAdapterInput<TRegistry, TRootKey>
): RegistryBoundGraphAdapter<TRegistry, TRootKey> {
  type TBuckets = GraphBucketMapFromRegistry<TRegistry>;
  type TResult = GraphResultFromRegistry<TRegistry>;

  const relationResolver = createRelationResolver(
    Object.values(input.registry)
  );

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TBuckets,
    TResult
  >({
    store: input.store,
    options: input.options,
    relationResolver
  });

  const rootSchema = input.registry[input.rootKey];

  // const normalizeRoot = (
  //   value: ExtractInputType<TRegistry[TRootKey]>
  // ): NormalizedData<
  //   ExtractInputType<TRegistry[TRootKey]>,
  //   TRegistry[TRootKey]
  // > => {
  //   return normalize(value, rootSchema);
  // };

  const normalizeRoot = (
    value: ExtractInputType<TRegistry[TRootKey]>
  ): NormalizedData<
    ExtractInputType<TRegistry[TRootKey]>,
    TRegistry[TRootKey]
  > => {
    // Explicitly pass the generic <TRegistry[TRootKey]>
    return normalize<
      ExtractInputType<TRegistry[TRootKey]>,
      TRegistry[TRootKey]
    >(value, rootSchema);
  };

  // const normalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
  //   bucketKey: K,
  //   value: ExtractInputType<TRegistry[K]>
  // ): NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]> => {
  //   return normalize(value, input.registry[bucketKey]);
  // };

  const normalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: ExtractInputType<TRegistry[K]>
  ): NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]> => {
    // Explicitly pass the generic <TRegistry[K]>
    return normalize<ExtractInputType<TRegistry[K]>, TRegistry[K]>(
      value,
      input.registry[bucketKey]
    );
  };

  // const denormalizeRoot = (
  //   value: NormalizedResult<
  //     ExtractInputType<TRegistry[TRootKey]>,
  //     TRegistry[TRootKey]
  //   >,
  //   entities: NormalizedEntities<TRegistry[TRootKey]>
  // ): ExtractInputType<TRegistry[TRootKey]> => {
  //   return denormalize(value, rootSchema, entities);
  // };

  const denormalizeRoot = (
    value: NormalizedResult<
      ExtractInputType<TRegistry[TRootKey]>,
      TRegistry[TRootKey]
    >,
    entities: NormalizedEntities<TRegistry[TRootKey]>
  ): ExtractInputType<TRegistry[TRootKey]> => {
    // Explicitly pass the generic <TRegistry[TRootKey]>
    return denormalize<TRegistry[TRootKey]>(value, rootSchema, entities);
  };

  // const denormalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
  //   bucketKey: K,
  //   value: NormalizedResult<ExtractInputType<TRegistry[K]>, TRegistry[K]>,
  //   entities: NormalizedEntities<TRegistry[K]>
  // ): ExtractInputType<TRegistry[K]> => {
  //   return denormalize(value, input.registry[bucketKey], entities);
  // };

  const denormalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: NormalizedResult<ExtractInputType<TRegistry[K]>, TRegistry[K]>,
    entities: NormalizedEntities<TRegistry[K]>
  ): ExtractInputType<TRegistry[K]> => {
    // Explicitly pass the generic <TRegistry[K]>
    return denormalize<TRegistry[K]>(
      value,
      input.registry[bucketKey],
      entities
    );
  };

  const { resultAtom } = graph.selectors;

  const ingestNormalized = (
    payload: GraphNormalizedPayload<TBuckets, TResult>
  ): IngestedPayload<GraphNormalizedPayload<TBuckets, TResult>, TResult> => {
    graph.ingest.normalized(payload);
    return { ...payload, resultAtom };
  };

  const ingestRoot = (
    value: ExtractInputType<TRegistry[TRootKey]>
  ): IngestedPayload<
    NormalizedData<ExtractInputType<TRegistry[TRootKey]>, TRegistry[TRootKey]>,
    TResult
  > => {
    const payload = normalizeRoot(value);
    // The payload is typed from the schema, the public ingest from the bucket
    // map. The two cannot be related at compile time, so it goes through the
    // ingest entry point that checks every bucket and entity at runtime.
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  const ingestEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: ExtractInputType<TRegistry[K]>
  ): IngestedPayload<
    NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]>,
    TResult
  > => {
    const payload = normalizeEntity(bucketKey, value);
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  return {
    registry: input.registry,
    rootKey: input.rootKey,
    rootSchema,
    graph,
    query: graph.query,
    normalize: {
      root: normalizeRoot,
      entity: normalizeEntity
    },
    denormalize: {
      root: denormalizeRoot,
      entity: denormalizeEntity
    },
    ingestNormalized,
    ingest: {
      root: ingestRoot,
      entity: ingestEntity
    },
    relationsOf: bucketKey => relationResolver(bucketKey) ?? []
  };
}

/**
 * Compose normalizer + graph adapter around one root schema.
 *
 * The root schema, and every schema it references, decide which fields of an
 * entity are relations. See `../common/schema-relations`.
 */
export function createSchemaBoundGraphAdapter<S extends SchemaNode>(
  input: SchemaBoundGraphAdapterInput<S>
): SchemaBoundGraphAdapter<S> {
  type TBuckets = GraphBucketMapFromSchema<S>;
  type TResult = GraphResultFromSchema<S>;

  const relationResolver = createRelationResolver([input.schema]);

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TBuckets,
    TResult
  >({
    store: input.store,
    options: input.options,
    relationResolver
  });

  const normalizeWithSchema = <I extends object>(value: I) => {
    return normalize(value, input.schema);
  };

  const denormalizeWithSchema = (
    value: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ): ExtractInputType<S> => {
    return denormalize(value, input.schema, entities);
  };

  const { resultAtom } = graph.selectors;

  const ingestNormalized = (
    payload: NormalizedData<ExtractInputType<S>, S>
  ): IngestedPayload<NormalizedData<ExtractInputType<S>, S>, TResult> => {
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  const ingest = <I extends object>(
    value: I
  ): IngestedPayload<NormalizedData<I, S>, TResult> => {
    const payload = normalizeWithSchema(value);
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  return {
    schema: input.schema,
    graph,
    normalize: normalizeWithSchema,
    denormalize: denormalizeWithSchema,
    ingestNormalized,
    ingest,
    relationsOf: bucketKey => relationResolver(bucketKey) ?? []
  };
}
