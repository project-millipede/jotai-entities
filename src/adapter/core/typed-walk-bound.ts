import type { ValueOf } from 'type-fest';
import {
  denormalizeTyped,
  describeSteps,
  normalizeTyped
} from '../../normalizer/typed-walk';
import type { Pair, SomeStep, Typed } from '../../normalizer/typed-walk';
import type { RelationResolver } from '../common/schema-relations';
import type {
  AdapterStore,
  EntityRecord,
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
 * 1. `Needs` is the buckets as they are stored: a dictionary per bucket.
 *    The adapter names the entity of each bucket, not the dictionary.
 * 2. `Paths` is the list relation paths of each bucket.
 *
 * @example
 * // Needs: { posts: Dictionary<StoredPost>; users: Dictionary<User> }
 * // Paths: { posts: 'comments'; users: never }
 * // => { posts: StoredPost; users: User }, tagged with the paths
 */
export type TypedBucketMap<Needs, Paths> = {
  [Key in keyof Needs & string]: EnsureEntityRecord<
    NonNullable<ValueOf<Needs[Key]>>
  >;
} & WithRelationPaths<Paths>;

// What the adapter's runtime asks a schema: is this a bucket, and which
// of its fields are lists of entities.
const createStepResolver = (roots: readonly SomeStep[]): RelationResolver => {
  const described = describeSteps(roots);

  return bucketKey => {
    const listPaths = described.get(bucketKey);
    return listPaths === undefined ? undefined : { listPaths };
  };
};

/**
 * The adapter around one typed root step.
 *
 * @example
 * const bound = createTypedGraphAdapter({ store, root: listOf(post) });
 * bound.ingest([{ id: 'p1', title: 'Hello', author: ada, comments: [] }]);
 * bound.graph.query.bucket('posts').entityRecord('p1');
 */
export const createTypedGraphAdapter = <
  P extends Pair,
  Needs extends object,
  Buckets extends Needs,
  Paths
>(input: {
  store: AdapterStore;
  root: Typed<P, Needs, Buckets, Paths>;
  options?: GraphAdapterOptions;
}) => {
  const { root } = input;

  const { graph, ingestPayload } = buildGraphAdapterWithIngest<
    TypedBucketMap<Needs, Paths>,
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
