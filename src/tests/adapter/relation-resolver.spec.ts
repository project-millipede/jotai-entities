import { describe, expect, test } from 'vitest';
import {
  createRelationResolver,
  declaredListRelationPaths
} from '../../adapter/common/schema-relations';
import { schema } from '../../normalizer';

/**
 * The adapter asks two things about a bucket: is it known, and which of its
 * fields are lists of ids it can address. `createRelationResolver` answers
 * both from the schema.
 *
 * 1. A list relation is addressable when a plain dotted path leads to it.
 * 2. The answer for a bucket is worked out once and handed out again, until
 *    a `define` changes the schema.
 */

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string };
type Product = { id: string };
type Comment = { id: string; body: string; author: User };
type Post = {
  id: string;
  author: User;
  comments: Comment[];
  meta: { editors: User[]; reviewer: User };
};
type Order = {
  id: string;
  tags: Tag[];
  items: { product: Product }[];
  groups: { members: User[] }[];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const product = schema<Product>().entity('products');
  const comment = schema<Comment>().entity('comments', { author: user });
  const post = schema<Post>().entity('posts', {
    author: user,
    comments: [comment],
    meta: { editors: [user], reviewer: user }
  });
  const order = schema<Order>().entity('orders', {
    tags: [tag],
    items: [{ product }],
    groups: [{ members: [user] }]
  });

  return { user, tag, product, comment, post, order };
};

describe('the relation resolver: what the adapter knows about a bucket', () => {
  test('the list relations of a bucket, with dotted paths for nested ones', () => {
    const { post } = createSchemas();
    const resolver = createRelationResolver([[post]]);

    expect(declaredListRelationPaths(resolver, 'posts')).toEqual([
      'comments',
      'meta.editors'
    ]);
  });

  test('a single relation is not a list path', () => {
    const { post } = createSchemas();
    const resolver = createRelationResolver([post]);

    expect(declaredListRelationPaths(resolver, 'comments')).toEqual([]);
    expect(declaredListRelationPaths(resolver, 'users')).toEqual([]);
  });

  test('a list inside a list of plain objects is not addressable', () => {
    const { order } = createSchemas();
    const resolver = createRelationResolver([order]);

    // `groups[].members` is a list of ids per group; no single dotted path
    // leads to it.
    expect(declaredListRelationPaths(resolver, 'orders')).toEqual(['tags']);
  });

  test('every bucket the roots reach is known, and no other', () => {
    const { post, order } = createSchemas();
    const resolver = createRelationResolver([post, order]);

    for (const bucketKey of [
      'posts',
      'comments',
      'users',
      'orders',
      'tags',
      'products'
    ]) {
      expect(resolver(bucketKey)).toBeDefined();
    }
    expect(resolver('drafts')).toBeUndefined();
    expect(declaredListRelationPaths(resolver, 'drafts')).toEqual([]);
  });

  test('a list relation added with define is known afterwards', () => {
    const { user } = createSchemas();
    const resolver = createRelationResolver([user]);

    expect(declaredListRelationPaths(resolver, 'users')).toEqual([]);

    user.define(self => ({ friends: [self] }));

    expect(declaredListRelationPaths(resolver, 'users')).toEqual(['friends']);
  });

  test('the answer for a bucket is worked out once and handed out again', () => {
    const { post } = createSchemas();
    const resolver = createRelationResolver([post]);

    expect(resolver('posts')).toBe(resolver('posts'));
    expect(declaredListRelationPaths(resolver, 'posts')).toBe(
      declaredListRelationPaths(resolver, 'posts')
    );
  });

  test('after a define the answer is worked out anew, once', () => {
    const { user } = createSchemas();
    const resolver = createRelationResolver([user]);
    const before = resolver('users');

    user.define(self => ({ friends: [self] }));

    expect(resolver('users')).not.toBe(before);
    expect(resolver('users')).toBe(resolver('users'));
  });
});
