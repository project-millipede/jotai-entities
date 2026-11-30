import { describe, expect, expectTypeOf, test } from 'vitest';
import { denormalize, normalize, schema as realSchema } from '../../normalizer';
import {
  denormalizeTyped,
  listOf,
  normalizeTyped,
  schema
} from '../../normalizer/typed-walk';

// Only the nested data types are declared, as with the real library.
type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };
type Post = {
  id: string;
  title: string;
  author: User;
  reviewer?: User;
  comments: Comment[];
};

// The real engine.
const realUser = realSchema<User>().entity('users');
const realComment = realSchema<Comment>().entity('comments', { author: realUser });
const realPost = realSchema<Post>().entity('posts', {
  author: realUser,
  reviewer: realUser,
  comments: [realComment]
});

// The typed walk.
const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  reviewer: user,
  comments: listOf(comment)
});

const ada: User = { id: 'u1', name: 'Ada' };
const bob: User = { id: 'u2', name: 'Bob' };
const createPosts = (): Post[] => [
  {
    id: 'p1',
    title: 'First',
    author: ada,
    reviewer: bob,
    comments: [
      { id: 'c1', body: 'Hi', author: ada },
      { id: 'c2', body: 'Yes', author: bob }
    ]
  },
  { id: 'p2', title: 'Second', author: bob, comments: [] }
];

type IsOptional<T, Key extends keyof T> = {} extends Pick<T, Key>
  ? 'optional'
  : 'required';

describe('typed walk: writing', () => {
  test('gives what the real normalize gives', () => {
    const typed = normalizeTyped(createPosts(), listOf(post));
    const real = normalize(createPosts(), [realPost]);

    expect(typed.result).toEqual(real.result);
    expect(typed.entities).toEqual(real.entities);
  });

  test('the result and the buckets are typed from the schema', () => {
    const { result, entities } = normalizeTyped(createPosts(), listOf(post));
    const first = entities.posts['p1'];

    expectTypeOf(result).toEqualTypeOf<string[]>();
    expectTypeOf(first?.author).toEqualTypeOf<string | undefined>();
    expectTypeOf(first?.comments).toEqualTypeOf<string[] | undefined>();
    expectTypeOf(entities.users['u1']?.name).toEqualTypeOf<string | undefined>();
    expect(first).toEqual({
      id: 'p1',
      title: 'First',
      author: 'u1',
      reviewer: 'u2',
      comments: ['c1', 'c2']
    });
  });

  test('an entity that comes twice is stored once; the later copy wins', () => {
    const { entities } = normalizeTyped(
      [
        { id: 'p1', title: 'A', author: { id: 'u1', name: 'Ada' }, comments: [] },
        { id: 'p2', title: 'B', author: { id: 'u1', name: 'Ada L.' }, comments: [] }
      ],
      listOf(post)
    );

    expect(entities.users).toEqual({ u1: { id: 'u1', name: 'Ada L.' } });
  });

  test('every bucket the schema names is there, also an empty one', () => {
    const typed = normalizeTyped(
      { id: 'p1', title: 'A', author: ada, comments: [] },
      post
    );
    const real = normalize(
      { id: 'p1', title: 'A', author: ada, comments: [] },
      realPost
    );

    expect(Object.keys(typed.entities).sort()).toEqual(['comments', 'posts', 'users']);
    expect(Object.keys(real.entities).sort()).toEqual(['posts', 'users']);
  });

  test('an empty bucket is there at every call for a schema, not only the first', () => {
    const first = normalizeTyped(
      { id: 'p1', title: 'A', author: ada, comments: [] },
      post
    );
    const second = normalizeTyped(
      { id: 'p1', title: 'A', author: ada, comments: [] },
      post
    );

    // The names of the buckets are worked out once per schema and kept.
    expect(Object.keys(second.entities).sort()).toEqual([
      'comments',
      'posts',
      'users'
    ]);
    expect(second).toEqual(first);
    // Every call has buckets of its own.
    expect(second.entities.comments).not.toBe(first.entities.comments);
  });

  test('mistakes are reported at the call', () => {
    const calls = () => {
      // @ts-expect-error A post needs a title.
      normalizeTyped({ id: 'p1', author: ada, comments: [] }, post);
      // @ts-expect-error The author is a user, not a string.
      normalizeTyped({ id: 'p1', title: 'A', author: 'u1', comments: [] }, post);
      // @ts-expect-error One post where a list of posts is declared.
      normalizeTyped({ id: 'p1', title: 'A', author: ada, comments: [] }, listOf(post));
    };

    expect(calls).toBeTypeOf('function');
  });

  test('an id that is not a string is refused, by the real check', () => {
    const numbered: unknown = { id: 1, title: 'A', author: ada, comments: [] };

    expect(() =>
      normalizeTyped(numbered as Post, post)
    ).toThrow(TypeError);
  });
});

describe('typed walk: there and back', () => {
  test('write with the typed walk, read with the typed walk', () => {
    const { result, entities } = normalizeTyped(createPosts(), listOf(post));

    const back: Post[] = denormalizeTyped(result, listOf(post), entities);
    const [first] = back;

    expect(back).toEqual(createPosts());
    expect(first?.comments[0]?.author).toBe(first?.author);
    if (first !== undefined) {
      expectTypeOf<IsOptional<typeof first, 'author'>>().toEqualTypeOf<'required'>();
      expectTypeOf<IsOptional<typeof first, 'reviewer'>>().toEqualTypeOf<'optional'>();
    }
  });

  test('the two engines read each other', () => {
    const typed = normalizeTyped(createPosts(), listOf(post));
    const real = normalize(createPosts(), [realPost]);

    expect(denormalize(typed.result, [realPost], typed.entities)).toEqual(createPosts());
    expect(denormalizeTyped(real.result, listOf(post), real.entities)).toEqual(createPosts());
  });

  test('an id that is not stored is an error on reading', () => {
    const { entities } = normalizeTyped(createPosts(), listOf(post));

    expect(() => denormalizeTyped('gone', post, entities)).toThrow(
      new TypeError('Bucket "posts": no entity is stored under "gone".')
    );
  });
});
