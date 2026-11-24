import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import {
  createGraphAdapter,
  createRegistryBoundGraphAdapter,
  createSchemaBoundGraphAdapter
} from '../../adapter';
import { normalize, schema, type SchemaNode } from '../../normalizer';

/**
 * An adapter bound to a schema takes its relations from that schema.
 * An adapter without one has to guess them from the data.
 */

type User = { id: string; name: string; friends?: User[] };

type Vote = { id: string; sentiment: { voter: User; variant?: string } };

type Comment = {
  id: string;
  body: string;
  author: User;
  votes: Vote[];
  replies?: Comment[];
};

type Post = {
  id: string;
  title: string;
  // Plain data that merely looks like a list of ids.
  tags: string[];
  author: User;
  comments: Comment[];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const vote = schema<Vote>().entity('votes', { sentiment: { voter: user } });
  const comment = schema<Comment>()
    .entity('comments', { author: user, votes: [vote] })
    .define(self => ({ replies: [self] }));
  const post = schema<Post>().entity('posts', {
    author: user,
    comments: [comment]
  });

  return { user, vote, comment, post };
};

const createPost = (): Post => {
  const ada: User = { id: 'u1', name: 'Ada' };

  return {
    id: 'p1',
    title: 'Post 1',
    tags: ['a', 'a', 'b'],
    author: ada,
    comments: [
      {
        id: 'c1',
        body: 'first',
        author: ada,
        votes: [{ id: 'v1', sentiment: { voter: ada } }],
        replies: [{ id: 'c2', body: 'reply', author: ada, votes: [] }]
      }
    ]
  };
};

const createBoundAdapter = () => {
  const schemas = createSchemas();
  const bound = createSchemaBoundGraphAdapter({
    store: createStore(),
    schema: [schemas.post]
  });

  return { ...schemas, bound, graph: bound.graph };
};

/**
 * TEST-ONLY WIDENING. Not library API; nothing in the library depends on it,
 * and application code binds its schema directly, as `createBoundAdapter`
 * above does.
 *
 * `bind` takes the schema through a parameter typed `SchemaNode` instead of a
 * generic one, which throws the schema's specific type away on purpose. Such
 * an adapter knows its schema at runtime only: at compile time every relation
 * path is accepted. The tests use it to reach the runtime checks, which a
 * precisely typed adapter never lets a caller get to.
 */
const createRuntimeOnlyBoundAdapter = () => {
  const schemas = createSchemas();
  const bind = (rootSchema: SchemaNode) =>
    createSchemaBoundGraphAdapter({ store: createStore(), schema: rootSchema });
  const bound = bind([schemas.post]);

  return { ...schemas, bound, graph: bound.graph };
};

describe('schema-derived relations', () => {
  test('relationsOf lists list, single and nested relations of a bucket', () => {
    const { bound } = createBoundAdapter();

    expect(bound.relationsOf('posts')).toEqual([
      { path: 'author', kind: 'single', target: 'users' },
      { path: 'comments', kind: 'list', target: 'comments' }
    ]);

    // A relation inside a plain object schema is addressed by a dotted path.
    expect(bound.relationsOf('votes')).toEqual([
      { path: 'sentiment.voter', kind: 'single', target: 'users' }
    ]);

    // A self-reference is a relation like any other.
    expect(bound.relationsOf('comments')).toEqual([
      { path: 'author', kind: 'single', target: 'users' },
      { path: 'votes', kind: 'list', target: 'votes' },
      { path: 'replies', kind: 'list', target: 'comments' }
    ]);

    expect(bound.relationsOf('users')).toEqual([]);
    expect(bound.relationsOf('not-a-bucket')).toEqual([]);
  });

  test('bound adapter tracks declared list relations and nothing else', () => {
    const { bound, graph } = createBoundAdapter();

    bound.ingest([createPost()]);

    const posts = graph.query.bucket('posts');

    // `tags` is not named by the schema: it stays exactly as it came in.
    expect(posts.entityRecord('p1')?.tags).toEqual(['a', 'a', 'b']);

    expect(
      graph.store.get(graph.selectors.relationPathListAtom('posts', 'p1'))
    ).toEqual(['comments']);
    expect(posts.relationIdList('p1', 'comments')).toEqual(['c1']);

    // Schemas reached through the root are covered as well.
    expect(
      graph.store.get(graph.selectors.relationPathListAtom('comments', 'c1'))
    ).toEqual(['votes', 'replies']);
    expect(graph.query.bucket('comments').relationIdList('c1', 'replies')).toEqual(
      ['c2']
    );
  });

  test('adapter without a schema treats every string array as a relation', () => {
    const { post } = createSchemas();
    const graph = createGraphAdapter(createStore());

    graph.ingest.normalized(normalize([createPost()], [post]));

    // The contrast to the bound adapter: `tags` is taken for a relation, and
    // its duplicate entry is removed along the way.
    expect(
      graph.store.get(graph.selectors.relationPathListAtom('posts', 'p1'))
    ).toEqual(['tags', 'comments']);
    expect(graph.query.bucket('posts').entityRecord('p1')?.tags).toEqual([
      'a',
      'b'
    ]);
  });

  test('relation path types offer declared list relations only', () => {
    const { graph } = createBoundAdapter();

    // `tags` is an array field and `author` is a relation, but only
    // `comments` is a LIST relation.
    expectTypeOf(graph.query.bucket('posts').relationIdList)
      .parameter(1)
      .toEqualTypeOf<'comments'>();
    expectTypeOf(graph.query.bucket('comments').relationIdList)
      .parameter(1)
      .toEqualTypeOf<'votes' | 'replies'>();

    // A bucket without list relations, and a bucket the schema does not know.
    expectTypeOf(graph.query.bucket('users').relationIdList)
      .parameter(1)
      .toEqualTypeOf<never>();
    expectTypeOf(graph.query.bucket('not-a-bucket').relationIdList)
      .parameter(1)
      .toEqualTypeOf<never>();

    expect(graph.query.bucket('posts').relationIdList('p1', 'comments')).toEqual(
      []
    );
  });

  test('relation ops and relation reads refuse undeclared fields at runtime', () => {
    const { bound, graph } = createRuntimeOnlyBoundAdapter();

    bound.ingest([createPost()]);

    const posts = graph.query.bucket('posts');

    expect(
      graph.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'tags',
        ids: ['c']
      })
    ).toBe(false);
    expect(posts.entityRecord('p1')?.tags).toEqual(['a', 'a', 'b']);
    expect(posts.relationIdList('p1', 'tags')).toEqual([]);

    expect(
      graph.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids: ['c9']
      })
    ).toBe(true);
    expect(posts.relationIdList('p1', 'comments')).toEqual(['c1', 'c9']);
  });

  test('entity updates keep undeclared string arrays as plain data', () => {
    const { bound, graph } = createBoundAdapter();

    bound.ingest([createPost()]);

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { tags: ['x', 'x'] }
    });

    expect(graph.query.bucket('posts').entityRecord('p1')?.tags).toEqual([
      'x',
      'x'
    ]);
    expect(
      graph.store.get(graph.selectors.relationPathListAtom('posts', 'p1'))
    ).toEqual(['comments']);
  });

  test('relations added with define() after binding are picked up', () => {
    // The static type of `user` cannot know about a later `define()`.
    const { user, bound, graph } = createRuntimeOnlyBoundAdapter();

    expect(bound.relationsOf('users')).toEqual([]);

    user.define(self => ({ friends: [self] }));

    expect(bound.relationsOf('users')).toEqual([
      { path: 'friends', kind: 'list', target: 'users' }
    ]);

    // The author object is shared by the post and its comments.
    const post = createPost();
    post.author.friends = [{ id: 'u2', name: 'Grace' }];

    bound.ingest([post]);

    expect(graph.query.bucket('users').relationIdList('u1', 'friends')).toEqual([
      'u2'
    ]);
    expect(graph.query.bucket('users').entityRecord('u2')).toEqual({
      id: 'u2',
      name: 'Grace'
    });
  });

  test('registry-bound adapter derives relations from its registry', () => {
    const { post, comment } = createSchemas();
    const bound = createRegistryBoundGraphAdapter({
      store: createStore(),
      registry: { posts: post, comments: comment },
      rootKey: 'posts'
    });

    bound.ingest.root(createPost());

    expect(bound.relationsOf('posts')).toEqual([
      { path: 'author', kind: 'single', target: 'users' },
      { path: 'comments', kind: 'list', target: 'comments' }
    ]);
    expect(bound.query.bucket('posts').entityRecord('p1')?.tags).toEqual([
      'a',
      'a',
      'b'
    ]);
    expect(bound.query.bucket('posts').relationIdList('p1', 'comments')).toEqual(
      ['c1']
    );
  });
});
