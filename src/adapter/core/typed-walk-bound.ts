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
import type { GraphAdapterOptions } from './types';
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
 * The adapter around one typed root step.
 *
 * @example
 * const bound = createTypedGraphAdapter({ store, schema: listOf(post) });
 * bound.ingest([{ id: 'p1', title: 'Hello', author: ada, comments: [] }]);
 * bound.graph.query.bucket('posts').entityRecord('p1');
 *
 * @example
 * // Every relation as an atom, typed from the steps.
 * const { linkedEntityAtom } = bound.graph.selectors;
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
}) => {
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
    ingest
  };
};
