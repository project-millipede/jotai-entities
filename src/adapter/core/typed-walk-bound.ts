import type { ValueOf } from 'type-fest';
import { denormalizeTyped, normalizeTyped } from '../../normalizer/typed-walk';
import type {
  BuilderSchema,
  Forms,
  IdForm,
  NestedForm
} from '../../normalizer/typed-walk';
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
 * The adapter's bucket map, from the three things a typed step states.
 *
 * 1. `ReachedEntities` is the buckets as they are stored: a dictionary per
 *    bucket. The adapter names the entity of each bucket, not the
 *    dictionary.
 * 2. `Paths` is the list relation paths of each bucket.
 * 3. `Links` is every relation of each bucket, with the bucket it leads
 *    to. It is what the type of a linked entity is worked out from
 *    (`LinkedEntityOf`).
 *
 * @example
 * // ReachedEntities: { posts: Dictionary<StoredPost>;
 * //                    users: Dictionary<User> }
 * // Paths: { posts: 'comments'; users: never }
 * // Links: { posts: RelationLink<'author', 'entity', 'users'>
 * //                | RelationLink<'comments', 'entityList', 'comments'>;
 * //          users: never }
 * // => { posts: StoredPost; users: User }, tagged with the paths and
 * //    the links
 */
export type TypedBucketMap<ReachedEntities, Paths, Links> = {
  [Key in keyof ReachedEntities & string]: EnsureEntityRecord<
    NonNullable<ValueOf<ReachedEntities[Key]>>
  >;
} & WithRelationPaths<Paths> &
  WithRelationLinks<Links>;

/**
 * The adapter around one typed root step.
 *
 * @example
 * const bound = createTypedGraphAdapter({ store, root: listOf(post) });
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
  Paths,
  Links
>(input: {
  store: AdapterStore;
  root: BuilderSchema<F, ReachedEntities, WrittenEntities, Paths, Links>;
  options?: GraphAdapterOptions;
}) => {
  const { root } = input;

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TypedBucketMap<ReachedEntities, Paths, Links>,
    IdForm<F>
  >({
    store: input.store,
    options: input.options,
    // What the runtime asks of a schema, read off the plan the root states.
    relationResolver: createPlanResolver([root.node()])
  });

  const { resultAtom } = graph.selectors;

  const normalize = (value: NestedForm<F>) => normalizeTyped(value, root);

  const denormalize = (
    value: IdForm<F>,
    entities: ReachedEntities
  ): NestedForm<F> => denormalizeTyped(value, root, entities);

  const ingest = (value: NestedForm<F>) => {
    const payload = normalize(value);
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  return { root, graph, normalize, denormalize, ingest };
};
