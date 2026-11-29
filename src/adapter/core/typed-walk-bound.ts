import type { ValueOf } from 'type-fest';
import {
  denormalizeTyped,
  normalizeTyped,
  planSteps
} from '../../normalizer/typed-walk';
import type { Pair, SomeStep, Typed } from '../../normalizer/typed-walk';
import type { RelationResolver } from '../common/schema-relations';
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
 * 1. `Needs` is the buckets as they are stored: a dictionary per bucket.
 *    The adapter names the entity of each bucket, not the dictionary.
 * 2. `Paths` is the list relation paths of each bucket.
 * 3. `Links` is every relation of each bucket, with the bucket it leads
 *    to. It is what the type of a linked entity is worked out from
 *    (`LinkedEntityOf`).
 *
 * @example
 * // Needs: { posts: Dictionary<StoredPost>; users: Dictionary<User> }
 * // Paths: { posts: 'comments'; users: never }
 * // Links: { posts: RelationLink<'author', 'single', 'users'>
 * //                | RelationLink<'comments', 'list', 'comments'>;
 * //          users: never }
 * // => { posts: StoredPost; users: User }, tagged with the paths and
 * //    the links
 */
export type TypedBucketMap<Needs, Paths, Links> = {
  [Key in keyof Needs & string]: EnsureEntityRecord<
    NonNullable<ValueOf<Needs[Key]>>
  >;
} & WithRelationPaths<Paths> &
  WithRelationLinks<Links>;

// What the adapter's runtime asks a schema: is this a bucket, which of
// its fields are relations, and where does each lead.
const createStepResolver = (roots: readonly SomeStep[]): RelationResolver => {
  const planned = planSteps(roots);

  return bucketKey => planned.get(bucketKey);
};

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
  P extends Pair,
  Needs extends object,
  Buckets extends Needs,
  Paths,
  Links
>(input: {
  store: AdapterStore;
  root: Typed<P, Needs, Buckets, Paths, Links>;
  options?: GraphAdapterOptions;
}) => {
  const { root } = input;

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TypedBucketMap<Needs, Paths, Links>,
    P['in']
  >({
    store: input.store,
    options: input.options,
    relationResolver: createStepResolver([root])
  });

  const { resultAtom } = graph.selectors;

  const normalize = (value: P['out']) => normalizeTyped(value, root);

  const denormalize = (value: P['in'], entities: Needs): P['out'] =>
    denormalizeTyped(value, root, entities);

  const ingest = (value: P['out']) => {
    const payload = normalize(value);
    ingestPayload(payload);
    return { ...payload, resultAtom };
  };

  return { root, graph, normalize, denormalize, ingest };
};
