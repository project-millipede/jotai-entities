import { createStore } from 'jotai/vanilla';
import { describe, expect, test } from 'vitest';
import {
  createRegistryBoundGraphAdapter,
  createSchemaBoundGraphAdapter
} from '../../adapter';
import { createRelationResolver } from '../../adapter/common/schema-relations';
import { schema } from '../../normalizer';

/**
 * An adapter locks every schema its roots reach when it is created:
 * before any data is loaded.
 *
 * 1. All relations are defined before the adapter is created.
 * 2. Afterwards a `define` may repeat the relations, and may not change
 *    them.
 * 3. The adapter and the walks hold the same plan objects.
 */

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string };
type Comment = { id: string; body: string; author?: User };
type Post = {
  id: string;
  title: string;
  author?: User;
  comments?: Comment[];
  tags?: Tag[];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const comment = schema<Comment>().entity('comments', { author: user });
  const post = schema<Post>().entity('posts', { author: user });

  return { user, tag, comment, post };
};

const lockedMessage = (bucket: string, changes: string): string =>
  `Bucket "${bucket}": its definition is locked, because entities were ` +
  `stored under it (${changes}). Define all relations before loading data.`;

describe('creating an adapter locks the schemas its roots reach', () => {
  test('a define that changes a relation is rejected, before any data', () => {
    const { user, comment, post } = createSchemas();
    createSchemaBoundGraphAdapter({ store: createStore(), schema: [post] });

    expect(() => post.define({ comments: [comment] })).toThrow(
      new TypeError(lockedMessage('posts', 'added: "comments"'))
    );
    // Reached through `post.author`.
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(
      new TypeError(lockedMessage('users', 'added: "friends"'))
    );
  });

  test('a define that repeats the relations passes', () => {
    const { user, post } = createSchemas();
    createSchemaBoundGraphAdapter({ store: createStore(), schema: [post] });

    expect(() => post.define({ author: user })).not.toThrow();
  });

  test('a schema the roots do not reach stays open', () => {
    const { user, tag, comment, post } = createSchemas();
    createSchemaBoundGraphAdapter({ store: createStore(), schema: [post] });

    expect(() => tag.define({})).not.toThrow();
    expect(() => comment.define({ author: user })).not.toThrow();
    expect(() => comment.define({ author: undefined })).not.toThrow();
  });

  test('relations defined before the adapter exists are used', () => {
    const { comment, post } = createSchemas();
    post.define({ comments: [comment] });

    const store = createStore();
    const bound = createSchemaBoundGraphAdapter({ store, schema: [post] });
    bound.ingest([
      {
        id: 'p1',
        title: 'First',
        author: { id: 'u1', name: 'Ada' },
        comments: [{ id: 'c1', body: 'Hello' }]
      }
    ]);

    expect(store.get(bound.graph.selectors.bucketKeysAtom)).toEqual([
      'users',
      'comments',
      'posts'
    ]);
    expect(bound.graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'First',
      author: 'u1',
      comments: ['c1']
    });
  });

  test('a registry-bound adapter locks the schemas of its registry', () => {
    const { user, comment, post } = createSchemas();
    createRegistryBoundGraphAdapter({
      store: createStore(),
      registry: { posts: post, users: user },
      rootKey: 'posts'
    });

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(TypeError);
  });

  test('a rejected define changes nothing, and the adapter keeps working', () => {
    const { comment, post } = createSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);

    bound.ingest([
      { id: 'p1', title: 'First', comments: [{ id: 'c1', body: 'Hello' }] }
    ]);
    // `comments` is not a relation: the comment stays inside the post.
    expect(bound.graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'First',
      comments: [{ id: 'c1', body: 'Hello' }]
    });
  });
});

describe('the adapter and the walks hold the same plan', () => {
  test('what the look-up answers for a bucket is the plan of its schema', () => {
    const { user, post } = createSchemas();
    const resolver = createRelationResolver([[post]]);

    expect(resolver('posts')).toBe(post.plan);
    expect(resolver('users')).toBe(user.plan);
    expect(resolver('drafts')).toBeUndefined();
  });
});
