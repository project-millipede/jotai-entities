import { denormalize, normalize } from '../../normalizer';
import type { ValueOf } from 'type-fest';
import type {
  EntityType,
  ExtractInputType,
  NormalizedData,
  NormalizedEntities,
  NormalizedResult
} from '../../normalizer';
import type { EntitySchema } from '../../normalizer/entity-v2';
import type { AdapterStore, EntityRecord } from '../common/types';
import type {
  GraphAdapterHandle,
  GraphAdapterOptions,
  GraphAdapterQueryApi,
  GraphNormalizedPayload
} from './types';
import { buildGraphAdapter } from './runtime';

/**
 * Ensures that the provided type conforms to an EntityRecord.
 * Falls back to EntityRecord if it doesn't.
 * This completely DRYs up our mapped type bucket validators!
 */
type EnsureEntityRecord<T> = T extends EntityRecord ? T : EntityRecord;

/**
 * We replace `object` with `Record<string, unknown>` to represent any valid entity shape,
 * and we simply OMIT the 3rd generic because the class provides a default that
 * perfectly satisfies its own constraints!
 */
export type GraphSchemaRegistry = Record<
  string,
  EntitySchema<Record<string, unknown>, string>
>;

export type RegistryBucketKey<TRegistry extends GraphSchemaRegistry> = Extract<
  keyof TRegistry,
  string
>;

/**
 * Derive graph bucket records from a typed entity-schema registry.
 *
 * Each registry entry key becomes one graph bucket key.
 */
export type GraphBucketMapFromRegistry<TRegistry extends GraphSchemaRegistry> =
  {
    [K in RegistryBucketKey<TRegistry>]: EnsureEntityRecord<
      EntityType<TRegistry[K]>
    >;
  };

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
  ExtractGraphBuckets<NormalizedEntities<S>>;

export type SchemaBoundGraphAdapterInput<S> = {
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

export type SchemaBoundGraphAdapter<S> = {
  schema: S;
  graph: GraphAdapterHandle<GraphBucketMapFromSchema<S>>;
  normalize: <I extends object>(input: I) => NormalizedData<I, S>;
  denormalize: (
    input: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ) => ExtractInputType<S>;
  ingestNormalized: (
    payload: NormalizedData<ExtractInputType<S>, S>
  ) => NormalizedData<ExtractInputType<S>, S>;
  ingest: <I extends object>(input: I) => NormalizedData<I, S>;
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
  graph: GraphAdapterHandle<GraphBucketMapFromRegistry<TRegistry>>;
  query: GraphAdapterQueryApi<GraphBucketMapFromRegistry<TRegistry>>;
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
    payload: GraphNormalizedPayload<GraphBucketMapFromRegistry<TRegistry>>
  ) => GraphNormalizedPayload<GraphBucketMapFromRegistry<TRegistry>>;
  ingest: {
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
};

/**
 * Compose graph runtime + normalizer against a typed entity registry.
 */
export function createRegistryBoundGraphAdapter<
  TRegistry extends GraphSchemaRegistry,
  TRootKey extends RegistryBucketKey<TRegistry>
>(
  input: RegistryBoundGraphAdapterInput<TRegistry, TRootKey>
): RegistryBoundGraphAdapter<TRegistry, TRootKey> {
  type TBuckets = GraphBucketMapFromRegistry<TRegistry>;

  // THE FIX: We pass the base constraint `Record<string, EntityRecord>` to bypass
  // constraint math, then immediately cast it to the precise Handle type!
  const graph = buildGraphAdapter<Record<string, EntityRecord>>({
    store: input.store,
    options: input.options
  }) as unknown as GraphAdapterHandle<TBuckets>;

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

  const ingestNormalized = (
    payload: GraphNormalizedPayload<TBuckets>
  ): GraphNormalizedPayload<TBuckets> => {
    graph.ingest.normalized(payload);
    return payload;
  };

  const ingestRoot = (
    value: ExtractInputType<TRegistry[TRootKey]>
  ): NormalizedData<
    ExtractInputType<TRegistry[TRootKey]>,
    TRegistry[TRootKey]
  > => {
    const payload = normalizeRoot(value);
    // Boundary Cast (as unknown as ...) to prevent strict TS overlap errors
    // when mapping the deeply normalized payload into the Graph bucket map.
    graph.ingest.normalized(
      payload as unknown as GraphNormalizedPayload<TBuckets>
    );
    return payload;
  };

  const ingestEntity = <K extends RegistryBucketKey<TRegistry>>(
    bucketKey: K,
    value: ExtractInputType<TRegistry[K]>
  ): NormalizedData<ExtractInputType<TRegistry[K]>, TRegistry[K]> => {
    const payload = normalizeEntity(bucketKey, value);
    graph.ingest.normalized(
      payload as unknown as GraphNormalizedPayload<TBuckets>
    );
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
 */
export function createSchemaBoundGraphAdapter<S>(
  input: SchemaBoundGraphAdapterInput<S>
): SchemaBoundGraphAdapter<S> {
  type TBuckets = GraphBucketMapFromSchema<S>;

  // THE FIX: Pass the base Record, then cast to the proper Handle.
  // This guarantees 0 compiler crashes when the graph engine instantiates!
  const graph = buildGraphAdapter<Record<string, EntityRecord>>({
    store: input.store,
    options: input.options
  }) as unknown as GraphAdapterHandle<TBuckets>;

  const normalizeWithSchema = <I extends object>(value: I) => {
    return normalize(value, input.schema);
  };

  const denormalizeWithSchema = (
    value: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ): ExtractInputType<S> => {
    return denormalize(value, input.schema, entities);
  };

  const ingestNormalized = (
    payload: NormalizedData<ExtractInputType<S>, S>
  ): NormalizedData<ExtractInputType<S>, S> => {
    graph.ingest.normalized(
      payload as unknown as GraphNormalizedPayload<TBuckets>
    );
    return payload;
  };

  const ingest = <I extends object>(value: I): NormalizedData<I, S> => {
    const payload = normalizeWithSchema(value);
    graph.ingest.normalized(
      payload as unknown as GraphNormalizedPayload<TBuckets>
    );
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
