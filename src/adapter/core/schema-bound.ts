import type { Atom } from 'jotai/vanilla';
import { denormalize, normalize } from '../../normalizer';
import type { ValueOf } from 'type-fest';
import type {
  DenormalizedResult,
  ExtractInputType,
  ListRelationPathsByBucket,
  NormalizedData,
  NormalizedEntities,
  NormalizedResult,
  RelationLinksByBucket,
  SchemaNode
} from '../../normalizer';
import { createRelationResolver } from '../common/schema-relations';
import type {
  AdapterStore,
  EntityRecord,
  WithRelationLinks,
  WithRelationPaths
} from '../common/types';
import type { GraphAdapterHandle, GraphAdapterOptions } from './types';
import { buildGraphAdapterWithIngest } from './runtime';

/**
 * Ensures that the provided type conforms to an EntityRecord.
 * Falls back to EntityRecord if it doesn't.
 * This completely DRYs up our mapped type bucket validators!
 */
type EnsureEntityRecord<T> = T extends EntityRecord ? T : EntityRecord;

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
 * The buckets of a schema, as a finished type.
 *
 * 1. `extends infer Buckets` has the compiler work the buckets out once,
 *    here, and hand the result on. The type itself does not change.
 * 2. Without it the buckets are worked out again for every stored type
 *    that is read from them, and reading a list of linked entities in one
 *    go is refused (TS2589).
 * 3. It has to be `infer`. A name alone, or a condition without `infer`,
 *    changes nothing.
 *
 * TO BE REVISITED: a remedy at the place of use. It should go once the
 * buckets arrive here as a finished type.
 *
 * @example
 * // const post = schema<Post>().entity('posts', {
 * //   author: user,
 * //   comments: [comment]
 * // });
 * type Buckets = ResolvedEntities<[typeof post]>;
 * // => {
 * //   posts: Dictionary<{
 * //     id: string; title: string; author: string; comments: string[];
 * //   }>;
 * //   comments: Dictionary<{ id: string; body: string; author: string }>;
 * //   users: Dictionary<{ id: string; name: string }>;
 * // }
 */
type ResolvedEntities<S> =
  NormalizedEntities<S> extends infer Buckets ? Buckets : never;

/**
 * The buckets of a literal schema, as the adapter types them: one key per
 * bucket the schema reaches, holding the entity as it is stored.
 *
 * 1. The buckets of the schema are the only keys. A bucket name the schema
 *    does not have is refused by every call that takes one: `crud`,
 *    `query`, `relationOps` and the selectors.
 * 2. An entity is held as it is stored: a relation is the id it points at,
 *    or a list of ids.
 * 3. Two tags ride along with the keys: the list relation paths of each
 *    bucket, and every relation with the bucket it leads to.
 * 4. It is for the literal notation. On a builder schema it has no key.
 *
 * Type parameters:
 * - `S`: the root schema the adapter is created with
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 * // => {
 * //   posts: { id: string; title: string; author: string };
 * //   users: { id: string; name: string };
 * // }
 * // and the two tags of point 3
 *
 * const { graph } = createGraphAdapter({
 *   store: createStore(),
 *   schema: [post]
 * });
 * graph.query.bucket('drafts');
 * // does not compile: 'drafts' is not a bucket of the schema
 */
export type GraphBucketMapFromSchema<S> =
  ExtractGraphBuckets<ResolvedEntities<S>> &
  // The list relation paths each bucket's schema declares, so the relation
  // APIs of the adapter accept those paths and no others.
  WithRelationPaths<ListRelationPathsByBucket<S>> &
  // Every relation of each bucket, with the bucket it leads to. It is what
  // the type of a linked entity is worked out from (`LinkedEntityOf`).
  WithRelationLinks<RelationLinksByBucket<S>>;

/**
 * What `query.result()` holds for a schema-bound adapter: the normalized form
 * of the data the root schema describes.
 */
export type GraphResultFromSchema<S> = NormalizedResult<ExtractInputType<S>, S>;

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
 * const { result, resultAtom } = adapter.ingest([post]);
 * // result                => ['p1'], and stays ['p1']
 * // store.get(resultAtom) => ['p1'] now, the next ingest's result afterwards
 */
export type IngestedPayload<TPayload, TResult> = TPayload & {
  resultAtom: Atom<TResult | undefined>;
};

export type SchemaBoundGraphAdapterInput<S extends SchemaNode> = {
  store: AdapterStore;
  schema: S;
  options?: GraphAdapterOptions;
};

export type SchemaBoundGraphAdapter<S extends SchemaNode> = {
  schema: S;
  graph: GraphAdapterHandle<
    GraphBucketMapFromSchema<S>,
    GraphResultFromSchema<S>
  >;
  normalize: (
    input: ExtractInputType<S>
  ) => NormalizedData<ExtractInputType<S>, S>;
  denormalize: (
    input: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ) => DenormalizedResult<S>;
  ingestPayload: (
    payload: NormalizedData<ExtractInputType<S>, S>
  ) => IngestedPayload<
    NormalizedData<ExtractInputType<S>, S>,
    GraphResultFromSchema<S>
  >;
  ingest: (
    input: ExtractInputType<S>
  ) => IngestedPayload<
    NormalizedData<ExtractInputType<S>, S>,
    GraphResultFromSchema<S>
  >;
};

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

  const roots = [input.schema];
  const relationResolver = createRelationResolver(roots);

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TBuckets,
    TResult
  >({
    store: input.store,
    options: input.options,
    relationResolver
  });

  const normalizeWithSchema = (value: ExtractInputType<S>) => {
    return normalize(value, input.schema);
  };

  const denormalizeWithSchema = (
    value: NormalizedResult<ExtractInputType<S>, S>,
    entities: NormalizedEntities<S>
  ): DenormalizedResult<S> => {
    return denormalize(value, input.schema, entities);
  };

  const ingest = (
    value: ExtractInputType<S>
  ): IngestedPayload<NormalizedData<ExtractInputType<S>, S>, TResult> => {
    return ingestPayload(normalizeWithSchema(value));
  };

  return {
    schema: input.schema,
    graph,
    normalize: normalizeWithSchema,
    denormalize: denormalizeWithSchema,
    ingestPayload,
    ingest
  };
}
