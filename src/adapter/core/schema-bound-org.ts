// import { denormalize, normalize } from '../../normalizer';
import { denormalize } from '../../normalizer/denormalize-org';
import { normalize } from '../../normalizer/normalize-org';
import type {
  AnyEntitySchema,
  AnySchema,
  Dictionary,
  EntityType,
  NormalizedData,
  NormalizedEntities,
  NormalizedResult,
  Schema
} from '../../normalizer/types-original';
import type { AdapterStore, EntityRecord } from '../common/types';
import type {
  GraphAdapterHandle,
  GraphAdapterOptions,
  GraphAdapterQueryApi,
  GraphNormalizedPayload
} from './types';
import { buildGraphAdapter } from './runtime';

type SchemaInput<S extends AnySchema> = S extends Schema<infer T> ? T : never;

type DictionaryEntity<TDictionary> =
  TDictionary extends Dictionary<infer TEntity>
    ? Exclude<TEntity, undefined>
    : never;

export type GraphSchemaRegistry = Record<string, AnyEntitySchema>;
export type RegistryBucketKey<TRegistry extends GraphSchemaRegistry> = Extract<
  keyof TRegistry,
  string
>;

type RegistryBucketEntity<TSchema extends AnyEntitySchema> =
  EntityType<TSchema> extends EntityRecord ? EntityType<TSchema> : EntityRecord;

/**
 * Derive graph bucket records from a typed entity-schema registry.
 *
 * Each registry entry key becomes one graph bucket key.
 */
export type GraphBucketMapFromRegistry<TRegistry extends GraphSchemaRegistry> =
  {
    [K in RegistryBucketKey<TRegistry>]: RegistryBucketEntity<TRegistry[K]>;
  };

/**
 * Derive graph bucket records from a root normalizer schema.
 *
 * For each normalized entities dictionary bucket, extract the underlying
 * entity record shape.
 */
export type GraphBucketMapFromSchema<S extends AnySchema> = {
  [K in Extract<keyof NormalizedEntities<S>, string>]: DictionaryEntity<
    NormalizedEntities<S>[K]
  > extends EntityRecord
    ? DictionaryEntity<NormalizedEntities<S>[K]>
    : EntityRecord;
};

export type SchemaBoundGraphAdapterInput<S extends AnySchema> = {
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

export type SchemaBoundGraphAdapter<S extends AnySchema> = {
  schema: S;
  graph: GraphAdapterHandle<GraphBucketMapFromSchema<S>>;
  normalize: <I extends object>(input: I) => NormalizedData<I, S>;
  denormalize: (
    input: NormalizedResult<SchemaInput<S>, S>,
    entities: NormalizedEntities<S>
  ) => SchemaInput<S>;
  ingestNormalized: (
    payload: NormalizedData<SchemaInput<S>, S>
  ) => NormalizedData<SchemaInput<S>, S>;
  ingest: <I extends object>(input: I) => NormalizedData<I, S>;
};

/**
 * Registry-bound graph + normalizer wrapper.
 *
 * This is the preferred API for application integrations:
 * - one typed entity-schema registry map
 * - one root key for boot payloads
 * - one canonical normalizer implementation
 */
export type RegistryBoundGraphAdapter<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
> = {
  registry: TRegistry;
  rootKey: TRootKey;
  rootSchema: TRegistry[TRootKey];
  graph: GraphAdapterHandle<GraphBucketMapFromRegistry<TRegistry>>;
  query: GraphAdapterQueryApi<GraphBucketMapFromRegistry<TRegistry>>;
  normalize: {
    root: (
      input: SchemaInput<TRegistry[TRootKey]>
    ) => NormalizedData<SchemaInput<TRegistry[TRootKey]>, TRegistry[TRootKey]>;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: SchemaInput<TRegistry[K]>
    ) => NormalizedData<SchemaInput<TRegistry[K]>, TRegistry[K]>;
  };
  denormalize: {
    root: (
      input: NormalizedResult<
        SchemaInput<TRegistry[TRootKey]>,
        TRegistry[TRootKey]
      >,
      entities: NormalizedEntities<TRegistry[TRootKey]>
    ) => SchemaInput<TRegistry[TRootKey]>;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: NormalizedResult<SchemaInput<TRegistry[K]>, TRegistry[K]>,
      entities: NormalizedEntities<TRegistry[K]>
    ) => SchemaInput<TRegistry[K]>;
  };
  ingestNormalized: (
    payload: GraphNormalizedPayload<GraphBucketMapFromRegistry<TRegistry>>
  ) => GraphNormalizedPayload<GraphBucketMapFromRegistry<TRegistry>>;
  ingest: {
    root: (
      input: SchemaInput<TRegistry[TRootKey]>
    ) => NormalizedData<SchemaInput<TRegistry[TRootKey]>, TRegistry[TRootKey]>;
    entity: <K extends RegistryBucketKey<TRegistry>>(
      bucketKey: K,
      input: SchemaInput<TRegistry[K]>
    ) => NormalizedData<SchemaInput<TRegistry[K]>, TRegistry[K]>;
  };
};

/**
 * Compose graph runtime + normalizer against a typed entity registry.
 *
 * Prefer this over single-root-schema binding when you normalize mutations for
 * multiple entity buckets (posts/comments/votes/etc.).
 */
export function createRegistryBoundGraphAdapter<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
>(
  input: RegistryBoundGraphAdapterInput<TRegistry, TRootKey>
): RegistryBoundGraphAdapter<TRegistry, TRootKey> {
  type TBuckets = GraphBucketMapFromRegistry<TRegistry>;
  const graph = buildGraphAdapter<TBuckets>({
    store: input.store,
    options: input.options
  });
  const rootSchema = input.registry[input.rootKey];

  const normalizeRoot = (
    value: SchemaInput<TRegistry[TRootKey]>
  ): NormalizedData<SchemaInput<TRegistry[TRootKey]>, TRegistry[TRootKey]> => {
    return normalize(value, rootSchema);
  };

  const normalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: SchemaInput<TRegistry[K]>
  ): NormalizedData<SchemaInput<TRegistry[K]>, TRegistry[K]> => {
    return normalize(value, input.registry[bucketKey]);
  };

  const denormalizeRoot = (
    value: NormalizedResult<
      SchemaInput<TRegistry[TRootKey]>,
      TRegistry[TRootKey]
    >,
    entities: NormalizedEntities<TRegistry[TRootKey]>
  ): SchemaInput<TRegistry[TRootKey]> => {
    return denormalize(value, rootSchema, entities);
  };

  const denormalizeEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: NormalizedResult<SchemaInput<TRegistry[K]>, TRegistry[K]>,
    entities: NormalizedEntities<TRegistry[K]>
  ): SchemaInput<TRegistry[K]> => {
    return denormalize(value, input.registry[bucketKey], entities);
  };

  const ingestNormalized = (
    payload: GraphNormalizedPayload<TBuckets>
  ): GraphNormalizedPayload<TBuckets> => {
    graph.ingest.normalized(payload);
    return payload;
  };

  const ingestRoot = (
    value: SchemaInput<TRegistry[TRootKey]>
  ): NormalizedData<SchemaInput<TRegistry[TRootKey]>, TRegistry[TRootKey]> => {
    const payload = normalizeRoot(value);
    graph.ingest.normalized(payload as GraphNormalizedPayload<TBuckets>);
    return payload;
  };

  const ingestEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: SchemaInput<TRegistry[K]>
  ): NormalizedData<SchemaInput<TRegistry[K]>, TRegistry[K]> => {
    const payload = normalizeEntity(bucketKey, value);
    graph.ingest.normalized(payload as GraphNormalizedPayload<TBuckets>);
    return payload;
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
    }
  };
}

/**
 * Compose normalizer + graph adapter around one root schema.
 *
 * This keeps schema-bound normalize/denormalize logic and graph state handling
 * in one typed entrypoint.
 */
export function createSchemaBoundGraphAdapter<S extends AnySchema>(
  input: SchemaBoundGraphAdapterInput<S>
): SchemaBoundGraphAdapter<S> {
  type TBuckets = GraphBucketMapFromSchema<S>;
  const graph = buildGraphAdapter<TBuckets>({
    store: input.store,
    options: input.options
  });

  const normalizeWithSchema = <I extends object>(value: I) => {
    return normalize(value, input.schema);
  };

  const denormalizeWithSchema = (
    value: NormalizedResult<SchemaInput<S>, S>,
    entities: NormalizedEntities<S>
  ): SchemaInput<S> => {
    return denormalize(value, input.schema, entities);
  };

  const ingestNormalized = (
    payload: NormalizedData<SchemaInput<S>, S>
  ): NormalizedData<SchemaInput<S>, S> => {
    graph.ingest.normalized(payload);
    return payload;
  };

  const ingest = <I extends object>(value: I): NormalizedData<I, S> => {
    const payload = normalizeWithSchema(value);
    graph.ingest.normalized(payload);
    return payload;
  };

  return {
    schema: input.schema,
    graph,
    normalize: normalizeWithSchema,
    denormalize: denormalizeWithSchema,
    ingestNormalized,
    ingest
  };
}
