import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  denormalize,
  normalize,
  schema,
  type Entities,
  type EntityId,
  type EntityIdType,
  type EntityType,
  type ExtractInputType,
  type NormalizedEntities,
  type SchemaNode
} from '../../normalizer';

/**
 * Type-level regression tests for the normalizer.
 *
 * The `expectTypeOf` and `@ts-expect-error` lines assert nothing at runtime;
 * they are enforced by `pnpm typecheck`, which compiles this folder. Vitest
 * alone does not typecheck, so a green `pnpm test` says nothing about them.
 */

type Vote = { id: string };

type User = { id: string; name: string };

type Comment = {
  id: string;
  text: string;
  votes: Vote[];
  comments: Comment[];
  author?: User | null;
};

type Post = {
  id: string;
  title: string;
  tags: string[];
  comments: Comment[];
  author: User;
};

const createSchemas = () => {
  const vote = schema<Vote>().entity('votes');
  const user = schema<User>().entity('users');

  // Carries relations of its own AND references itself.
  const comment = schema<Comment>()
    .entity('comments', { votes: [vote], author: user })
    .define(self => ({ comments: [self] }));

  // Nests a schema that has a non-empty definition.
  const post = schema<Post>().entity('posts', {
    comments: [comment],
    author: user
  });

  return { vote, user, comment, post };
};

const createPosts = (): Post[] => {
  const ada: User = { id: 'u1', name: 'Ada' };

  return [
    {
      id: 'p1',
      title: 'Post 1',
      tags: ['a', 'b'],
      author: ada,
      comments: [
        {
          id: 'c1',
          text: 'first',
          votes: [{ id: 'v1' }],
          author: ada,
          comments: [{ id: 'c2', text: 'reply', votes: [], comments: [] }]
        }
      ]
    }
  ];
};

type NormalizedPost = {
  id: string;
  title: string;
  tags: string[];
  comments: string[];
  author: string;
};

type NormalizedComment = {
  id: string;
  text: string;
  votes: string[];
  comments: string[];
  author?: string | null;
};

describe('normalizer inferred types', () => {
  test('nested and self-referencing schemas normalize to id references', () => {
    const { post } = createSchemas();
    const normalized = normalize(createPosts(), [post]);

    expectTypeOf(normalized.result).toEqualTypeOf<string[]>();
    expectTypeOf(normalized.entities.posts['p1']).toEqualTypeOf<
      NormalizedPost | undefined
    >();
    expectTypeOf(normalized.entities.comments['c1']).toEqualTypeOf<
      NormalizedComment | undefined
    >();
    expectTypeOf(normalized.entities.users['u1']).toEqualTypeOf<
      User | undefined
    >();
    expectTypeOf(normalized.entities.votes['v1']).toEqualTypeOf<
      Vote | undefined
    >();

    expect(normalized).toEqual({
      result: ['p1'],
      entities: {
        posts: {
          p1: {
            id: 'p1',
            title: 'Post 1',
            tags: ['a', 'b'],
            author: 'u1',
            comments: ['c1']
          }
        },
        comments: {
          c1: {
            id: 'c1',
            text: 'first',
            votes: ['v1'],
            author: 'u1',
            comments: ['c2']
          },
          c2: { id: 'c2', text: 'reply', votes: [], comments: [] }
        },
        users: { u1: { id: 'u1', name: 'Ada' } },
        votes: { v1: { id: 'v1' } }
      }
    });
  });

  test('denormalize restores the input shape and type', () => {
    const { post } = createSchemas();
    const input = createPosts();
    const normalized = normalize(input, [post]);

    const restored = denormalize(normalized.result, [post], normalized.entities);

    expectTypeOf(restored).toEqualTypeOf<Post[]>();
    expect(restored).toEqual(input);
  });

  test('entity helper types resolve from a schema', () => {
    const { user, comment, post } = createSchemas();

    expectTypeOf<EntityIdType<typeof post>>().toEqualTypeOf<string>();

    expectTypeOf<EntityType<typeof post>>().toEqualTypeOf<NormalizedPost>();
    expectTypeOf<
      EntityType<typeof comment>
    >().toEqualTypeOf<NormalizedComment>();

    expectTypeOf<ExtractInputType<typeof post>>().toEqualTypeOf<Post>();
    expectTypeOf<ExtractInputType<[typeof post]>>().toEqualTypeOf<Post[]>();

    expectTypeOf<keyof NormalizedEntities<[typeof post]>>().toEqualTypeOf<
      'posts' | 'comments' | 'users' | 'votes'
    >();

    // Runtime anchor so the test is not assertion-free.
    expect([user.key, comment.key, post.key]).toEqual([
      'users',
      'comments',
      'posts'
    ]);
  });

  test('schema definitions reject fields that cannot be relations', () => {
    const { vote, user } = createSchemas();

    schema<Post>().entity('posts', {
      // @ts-expect-error `title` is a primitive, it cannot carry a sub-schema.
      title: user
    });

    schema<Post>().entity('posts', {
      // @ts-expect-error `author` is a User, a Vote schema does not describe it.
      author: vote
    });

    expect(user.key).toBe('users');
  });

  test('schema definitions reject misspelt fields next to valid ones', () => {
    const { user, comment } = createSchemas();

    schema<Post>().entity('posts', {
      author: user,
      // @ts-expect-error `coments` is not a field of Post.
      coments: [comment]
    });

    schema<Comment>()
      .entity('comments')
      // @ts-expect-error `comentz` is not a field of Comment.
      .define(self => ({ comments: [self], comentz: [self] }));

    expect(comment.key).toBe('comments');
  });

  test('a schema only known as SchemaNode normalizes without type blow-up', () => {
    const { post } = createSchemas();

    // TEST-ONLY WIDENING. `normalizeWith` is not library API and nothing in the
    // library depends on it. It exists to throw the schema's specific type
    // away on purpose, so the "some schema" case can be checked. Application
    // code passes the schema directly (`normalize(posts, [post])`) and gets
    // the precise types the other tests in this file assert.
    //
    // It widens because its parameter is typed `SchemaNode` instead of being
    // generic (`<S extends SchemaNode>(schema: S)` would keep the type). A
    // parameter is needed: `const wide: SchemaNode = [post]` would be narrowed
    // back to an array schema by the assignment.
    const normalizeWith = (wide: SchemaNode) => normalize(createPosts(), wide);
    const normalized = normalizeWith([post]);

    // Nothing specific can be derived from "some schema"; the types fall back
    // to their widest honest form instead of recursing without end.
    expectTypeOf(normalized.result).toEqualTypeOf<
      EntityId | object | undefined
    >();
    expectTypeOf<ExtractInputType<SchemaNode>>().toEqualTypeOf<object>();
    expectTypeOf(normalized.entities).toEqualTypeOf<Entities>();

    expect(normalized.result).toEqual(['p1']);
  });

  test('an id that is not a string is rejected', () => {
    // @ts-expect-error `id` is a number; ids are strings.
    schema<{ id: number; name: string }>();

    // Data the compiler does not check is rejected when it is normalized. The
    // schema goes through a `SchemaNode` parameter, as in the test above, so
    // the wrong ids compile.
    const { user } = createSchemas();
    const normalizeWith = (wide: SchemaNode, id: unknown) =>
      normalize([{ id, name: 'Ada' }], wide);

    expect(() => normalizeWith([user], 7)).toThrow(
      new TypeError('Entity "users": the id must be a string, got number.')
    );
    expect(() => normalizeWith([user], null)).toThrow(
      new TypeError('Entity "users": the id must be a string, got null.')
    );
  });
});
