import type { ValueOf } from 'type-fest';
import { denormalize, normalize } from '../../normalizer';
import type {
  BuilderSchema,
  Forms,
  IdForm,
  NestedForm
} from '../../normalizer/typed-walk';
import type { EntityListPathsOfLinksByBucket } from '../../normalizer/types/types.relations';
import { createPlanResolver } from '../common/schema-relations';
import type {
  AdapterStore,
  EntityRecord,
  WithRelationLinks,
  WithRelationPaths
} from '../common/types';
import type { IngestedPayload } from './schema-bound';
import type { GraphAdapterHandle, GraphAdapterOptions } from './types';
import { buildGraphAdapterWithIngest } from './runtime';

// =====================================================================
// The adapter on top of typed steps.
// No cast and no overload in this file.
// =====================================================================

type EnsureEntityRecord<T> = T extends EntityRecord ? T : EntityRecord;

/**
 * The adapter's bucket map, from the two things a typed step states.
 *
 * 1. `ReachedEntities` is the buckets as they are stored: a dictionary per
 *    bucket. The adapter names the entity of each bucket, not the
 *    dictionary.
 * 2. `Links` is every relation of each bucket, with the bucket it leads
 *    to. It is what the type of a linked entity is worked out from
 *    (`LinkedEntityOf`).
 * 3. The list relation paths of each bucket are read off `Links`
 *    (`EntityListPathsOfLinksByBucket`). A step does not state them.
 *
 * @example
 * // ReachedEntities: { posts: Dictionary<StoredPost>;
 * //                    users: Dictionary<User> }
 * // Links: { posts: { author: RelationLink<'entity', 'users'>;
 * //                   comments: RelationLink<'entityList', 'comments'> };
 * //          users: {} }
 * // => { posts: StoredPost; users: User }, tagged with the links and
 * //    with the paths read off them: { posts: 'comments'; users: never }
 */
export type TypedBucketMap<ReachedEntities, Links> = {
  [Key in keyof ReachedEntities & string]: EnsureEntityRecord<
    NonNullable<ValueOf<ReachedEntities[Key]>>
  >;
} & WithRelationPaths<EntityListPathsOfLinksByBucket<Links>> &
  WithRelationLinks<Links>;

/**
 * The flat form of the data of a builder schema.
 *
 * 1. It is what `normalize` hands back for the schema, and what
 *    `ingestPayload` of its adapter takes.
 * 2. `result` is the data in its id form: an id where an entity stood.
 * 3. `entities` is the buckets data is written into along the schema,
 *    each a dictionary of stored entities.
 *
 * Type parameters:
 * - `F`: the forms of the builder schema.
 * - `WrittenEntities`: the buckets data is written into along the schema.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * // The payload of `listOf(post)`:
 * // {
 * //   result: string[];
 * //   entities: {
 * //     posts: Dictionary<{ id: string; title: string; author: string }>;
 * //     users: Dictionary<User>;
 * //   };
 * // }
 */
type BuilderPayload<F extends Forms, WrittenEntities> = {
  result: IdForm<F>;
  entities: WrittenEntities;
};

/**
 * The adapter around one builder schema: what `createTypedGraphAdapter`
 * hands back.
 *
 * 1. `graph` reads and writes the store. It is typed from the buckets and
 *    the relations the schema states (`TypedBucketMap`).
 * 2. `ingest` takes nested data, normalizes it with the schema and stores
 *    it.
 * 3. `ingestPayload` stores data that is flat already: what `normalize`
 *    hands back (`BuilderPayload`).
 * 4. Both hand back what they stored, together with the atom of the
 *    adapter's result (`IngestedPayload`).
 * 5. `normalize` and `denormalize` go from nested to flat and back with
 *    the schema. They store nothing.
 * 6. `schema` is the schema the adapter was made from.
 * 7. The members are those of the adapter around a literal schema
 *    (`SchemaBoundGraphAdapter`), under the same names.
 *
 * Type parameters:
 * - `F`: the forms of the schema: the nested data it takes and the id
 *   form of that data.
 * - `ReachedEntities`: the buckets the schema reaches, as they are stored.
 * - `WrittenEntities`: the buckets data is written into along the schema.
 * - `Links`: every relation of each bucket, with the bucket it leads to.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 * const ada: User = { id: 'u1', name: 'Ada' };
 *
 * const store = createStore();
 * const adapter = createTypedGraphAdapter({ store, schema: listOf(post) });
 *
 * // Nested data: normalized with the schema, then stored.
 * const { result } = adapter.ingest([
 *   { id: 'p1', title: 'Hello', author: ada }
 * ]);
 * // result => ['p1']
 *
 * // Flat data: stored as it is.
 * const payload = adapter.normalize([
 *   { id: 'p2', title: 'Again', author: ada }
 * ]);
 * // payload => {
 * //   result: ['p2'],
 * //   entities: {
 * //     users: { u1: { id: 'u1', name: 'Ada' } },
 * //     posts: { p2: { id: 'p2', title: 'Again', author: 'u1' } }
 * //   }
 * // }
 * const stored = adapter.ingestPayload(payload);
 * // stored => the payload, with `resultAtom` added
 *
 * adapter.graph.query.bucket('posts').idList(); // ['p1', 'p2']
 * adapter.graph.query.result(); // ['p2'], the result of the last load
 */
export type BuilderGraphAdapter<
  F extends Forms,
  ReachedEntities,
  WrittenEntities,
  Links
> = {
  schema: BuilderSchema<F, ReachedEntities, WrittenEntities, Links>;
  graph: GraphAdapterHandle<TypedBucketMap<ReachedEntities, Links>, IdForm<F>>;
  normalize: (input: NestedForm<F>) => BuilderPayload<F, WrittenEntities>;
  denormalize: (input: IdForm<F>, entities: ReachedEntities) => NestedForm<F>;
  ingestPayload: (
    payload: BuilderPayload<F, WrittenEntities>
  ) => IngestedPayload<BuilderPayload<F, WrittenEntities>, IdForm<F>>;
  ingest: (
    input: NestedForm<F>
  ) => IngestedPayload<BuilderPayload<F, WrittenEntities>, IdForm<F>>;
};

/**
 * The adapter around one typed root step.
 *
 * @example
 * const adapter = createTypedGraphAdapter({ store, schema: listOf(post) });
 * adapter.ingest([{ id: 'p1', title: 'Hello', author: ada, comments: [] }]);
 * adapter.graph.query.bucket('posts').entityRecord('p1');
 *
 * @example
 * // Every relation as an atom, typed from the steps.
 * const { linkedEntityAtom } = adapter.graph.selectors;
 * const post = store.get(linkedEntityAtom('posts', 'p1'));
 * // post.author   => the atom of users/u1
 * // post.comments => one atom; its value is the atoms of the comments
 */
export const createTypedGraphAdapter = <
  F extends Forms,
  ReachedEntities extends object,
  WrittenEntities extends ReachedEntities,
  Links
>(input: {
  store: AdapterStore;
  schema: BuilderSchema<F, ReachedEntities, WrittenEntities, Links>;
  options?: GraphAdapterOptions;
}): BuilderGraphAdapter<F, ReachedEntities, WrittenEntities, Links> => {
  const { schema } = input;

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TypedBucketMap<ReachedEntities, Links>,
    IdForm<F>
  >({
    store: input.store,
    options: input.options,
    // What the runtime asks of a schema, read off the plan the root states.
    relationResolver: createPlanResolver([schema.node()])
  });

  const ingest = (value: NestedForm<F>) => {
    return ingestPayload(normalize(value, schema));
  };

  return {
    schema,
    graph,
    normalize: (value: NestedForm<F>) => normalize(value, schema),
    denormalize: (value: IdForm<F>, entities: ReachedEntities): NestedForm<F> =>
      denormalize(value, schema, entities),
    ingestPayload,
    ingest
  };
};
