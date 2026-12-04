import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import {
  createGraphAdapter,
  createSchemaBoundGraphAdapter,
  createTypedGraphAdapter
} from '../../adapter';
import { listOf, schema as builderSchema } from '../../builder';
import { schema } from '../../normalizer';

/**
 * `createGraphAdapter` states which adapter a schema gets, and the
 * compiler does not check that statement. These tests hold it: the
 * adapter a caller gets through it is the adapter the function of the
 * schema's notation makes.
 */
type User = { id: string; name: string };
type Meta = { note: string; editors: User[] };
type Post = { id: string; title: string; author: User; meta: Meta };

const user = schema<User>().entity('users');
const post = schema<Post>().entity('posts', {
  author: user,
  meta: { editors: [user] }
});

const builtUser = builderSchema<User>().entity('users', {});
const builtPost = builderSchema<Post>().entity('posts', {
  author: builtUser,
  meta: builderSchema<Meta>().object({ editors: listOf(builtUser) })
});

const ada: User = { id: 'u1', name: 'Ada' };
const posts: Post[] = [
  {
    id: 'p1',
    title: 'Hello',
    author: ada,
    meta: { note: 'checked', editors: [ada] }
  }
];
const stored = {
  posts: {
    p1: {
      id: 'p1',
      title: 'Hello',
      author: 'u1',
      meta: { note: 'checked', editors: ['u1'] }
    }
  },
  users: { u1: ada }
};

describe('createGraphAdapter: one adapter per notation', () => {
  test('a literal schema gets the literal adapter', () => {
    const one = createGraphAdapter({
      store: createStore(),
      schema: [post]
    });
    const literal = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    expectTypeOf(one).toEqualTypeOf<typeof literal>();

    expect(one.ingest(posts)).toMatchObject({
      result: ['p1'],
      entities: stored
    });
    expect(one.graph.query.bucket('users').idList()).toEqual(['u1']);
  });

  test('a builder schema gets the builder adapter', () => {
    const one = createGraphAdapter({
      store: createStore(),
      schema: listOf(builtPost)
    });
    const built = createTypedGraphAdapter({
      store: createStore(),
      schema: listOf(builtPost)
    });

    expectTypeOf(one).toEqualTypeOf<typeof built>();

    expect(one.ingest(posts)).toMatchObject({
      result: ['p1'],
      entities: stored
    });
    expect(one.graph.query.bucket('users').idList()).toEqual(['u1']);
  });
});
