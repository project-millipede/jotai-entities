import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema as realSchema } from '../../normalizer';
import { denormalizeTyped, listOf, normalizeTyped, schema } from '../../normalizer/typed-walk';

type User = { id: string; name: string };
type Comment = { id: string; body: string; commenter: User; comments?: Comment[] };
type Post = { id: string; title: string; author: User; comments: Comment[] };

// Today.
const realUser = realSchema<User>().entity('users');
const realComment = realSchema<Comment>()
  .entity('comments', { commenter: realUser })
  .define(self => ({ comments: [self] }));
const realPost = realSchema<Post>().entity('posts', { author: realUser, comments: [realComment] });

// The typed walk. No type is written, and the library holds no unchecked
// statement.
const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entityWithSelf(
  'comments',
  { commenter: user },
  self => ({ comments: listOf(self) })
);
const post = schema<Post>().entity('posts', { author: user, comments: listOf(comment) });

const createPost = (): Post => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };
  return {
    id: 'p1',
    title: 'First',
    author: bob,
    comments: [
      {
        id: 'c1',
        body: 'Hi',
        commenter: ada,
        comments: [
          { id: 'c2', body: 'Yes', commenter: bob, comments: [{ id: 'c3', body: 'No', commenter: ada }] }
        ]
      }
    ]
  };
};

describe('typed walk: a schema that points at itself, in the short form', () => {
  test('gives what the real engine gives, there and back', () => {
    const typed = normalizeTyped(createPost(), post);
    const real = normalize(createPost(), realPost);

    expect(typed.result).toEqual(real.result);
    expect(typed.entities).toEqual(real.entities);

    const back: Post = denormalizeTyped(typed.result, post, typed.entities);
    expect(back).toEqual(createPost());
    expect(back).toEqual(denormalize(real.result, realPost, real.entities));
  });

  test('the types are worked out', () => {
    const typed = normalizeTyped(createPost(), post);
    const back = denormalizeTyped(typed.result, post, typed.entities);

    // The bucket: the comments of a comment are ids.
    const ids: string[] | undefined = typed.entities.comments['c1']?.comments;
    // The result: three levels deep, still typed.
    const deepest: string | undefined =
      back.comments[0]?.comments?.[0]?.comments?.[0]?.body;

    expect(ids).toEqual(['c2']);
    expect(deepest).toBe('No');
  });

  test('a relation that does not fit the declared type is refused at the call', () => {
    type Thread = { id: string; replies?: Thread[] };
    const calls = () => {
      // Fits: a list of threads where a list of threads is declared.
      schema<Thread>().entityWithSelf('threads', {}, self => ({ replies: listOf(self) }));
      // @ts-expect-error One thread where a list of threads is declared.
      schema<Thread>().entityWithSelf('threads', {}, self => ({ replies: self }));
    };

    expect(calls).toBeTypeOf('function');
  });
});
