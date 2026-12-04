import { createStore } from 'jotai/vanilla';
import {
  createSchemaBoundGraphAdapter,
  type GraphAdapterDebug,
  type GraphAdapterHandle,
  type GraphAdapterOptions,
  type GraphAdapterStore,
  type GraphBucketMapFromSchema,
  type GraphResultFromSchema,
  type SchemaBoundGraphAdapter
} from '../../adapter';
import {
  schema,
  type ExtractInputType,
  type NormalizedData,
  type SchemaNode
} from '../../normalizer';

/**
 * The schema behind the canonical seed in `graph-seed.ts`: posts with a list
 * of comments, and users. Adapter and reactivity tests create their adapter
 * from it, so that the schema decides which fields are relations.
 */

export type SeedComment = { id: string; body: string };

export type SeedUser = { id: string; name: string };

export type SeedPost = { id: string; title: string; comments: SeedComment[] };

export const createSeedSchemas = () => {
  const comment = schema<SeedComment>().entity('comments');
  const user = schema<SeedUser>().entity('users');
  const post = schema<SeedPost>().entity('posts', { comments: [comment] });

  return { comment, user, post };
};

/**
 * The types of an adapter whose schema is known only as "some schema"
 * (`SchemaNode`): every bucket key and relation path is accepted at compile
 * time. See `bindWide` for why the tests want that.
 */
type SeedGraphBuckets = GraphBucketMapFromSchema<SchemaNode>;

type SeedGraphResult = GraphResultFromSchema<SchemaNode>;

/**
 * What `createSeedGraphAdapter` returns: the `graph` of the adapter, and
 * with it the adapter's `ingestPayload`, so that a test loads a flat payload
 * through the one object it holds.
 */
export type SeedGraphAdapter = GraphAdapterHandle<
  SeedGraphBuckets,
  SeedGraphResult
> &
  Pick<SchemaBoundGraphAdapter<SchemaNode>, 'ingestPayload'>;

/** A payload that `ingestPayload` of that adapter accepts. */
export type SeedGraphPayload = NormalizedData<
  ExtractInputType<SchemaNode>,
  SchemaNode
>;

/** The debug tools of that handle. */
export type SeedGraphDebug = GraphAdapterDebug<SeedGraphBuckets>;

/**
 * TEST-ONLY WIDENING. Not library API; nothing in the library depends on it,
 * and application code binds its schema directly:
 * `createSchemaBoundGraphAdapter({ store, schema })`.
 *
 * `bindWide` takes the schema through a parameter typed `SchemaNode` instead
 * of a generic one, which throws the schema's specific type away on purpose.
 * The adapter then knows its schema at runtime, while at compile time every
 * bucket key and relation path is accepted. The table-driven tests need that:
 * their rows carry `bucketKey: string` and entities typed as plain records.
 */
const bindWide = (
  rootSchema: SchemaNode,
  store: GraphAdapterStore,
  options?: GraphAdapterOptions
) => createSchemaBoundGraphAdapter({ store, schema: rootSchema, options });

/**
 * An adapter bound to the seed schema, typed widely (see `bindWide`).
 *
 * The root schema names both top-level buckets, so `posts`, `comments`
 * (reached through `posts`) and `users` are all described.
 */
export const createSeedGraphAdapter = (
  store: GraphAdapterStore = createStore(),
  options?: GraphAdapterOptions
): SeedGraphAdapter => {
  const { post, user } = createSeedSchemas();
  const { graph, ingestPayload } = bindWide(
    { posts: [post], users: [user] },
    store,
    options
  );

  return { ...graph, ingestPayload };
};
