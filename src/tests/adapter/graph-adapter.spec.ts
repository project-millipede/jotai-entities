import { describe, expectTypeOf, test } from 'vitest';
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
  });
});
