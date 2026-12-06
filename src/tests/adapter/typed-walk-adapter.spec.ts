import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createTypedGraphAdapter } from '../../adapter/core/typed-walk-bound';
import { listOf, schema } from '../../normalizer/typed-walk';

/**
 * The adapter on top of typed steps.
 */
type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };
type Meta = { note: string; editors: User[] };
type Post = {
  id: string;
  title: string;
  tags: string[];
  author: User;
  comments: Comment[];
  meta: Meta;
};

const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  comments: listOf(comment),
  meta: schema<Meta>().object({ editors: listOf(user) })
});

const createPosts = (): Post[] => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };

  return [
    {
      id: 'p1',
      title: 'Hello world',
      tags: ['a', 'b'],
      author: ada,
      comments: [
        { id: 'c1', body: 'first', author: bob },
        { id: 'c2', body: 'second', author: ada }
      ],
      meta: { note: 'draft', editors: [ada, bob] }
    },
    {
      id: 'p2',
      title: 'Second',
      tags: [],
      author: bob,
      comments: [],
      meta: { note: '', editors: [] }
    }
  ];
};

const createTyped = () =>
  createTypedGraphAdapter({
    store: createStore(),
    schema: listOf(post)
  });

describe('typed walk: the adapter on typed steps', () => {
  test('the buckets, the entities and the result are typed from the steps', () => {
    const typed = createTyped();
    typed.ingest(createPosts());

    const posts = typed.graph.query.bucket('posts');
    const stored = posts.entityRecord('p1');

    expectTypeOf(typed.graph.query.result()).toEqualTypeOf<string[] | undefined>();

    const title: string | undefined = stored?.title;
    const authorId: string | undefined = stored?.author;
    const commentIds: string[] | undefined = stored?.comments;
    const editorIds: string[] | undefined = stored?.meta.editors;
    const tags: string[] | undefined = stored?.tags;

    expect([title, authorId]).toEqual(['Hello world', 'u1']);
    expect(commentIds).toEqual(['c1', 'c2']);
    expect(editorIds).toEqual(['u1', 'u2']);
    expect(tags).toEqual(['a', 'b']);

    // @ts-expect-error `drafts` is not a bucket of the schema.
    typed.graph.query.bucket('drafts');
  });

  test('the list relation paths of each bucket are typed from the steps', () => {
    const typed = createTyped();
    typed.ingest(createPosts());

    const posts = typed.graph.query.bucket('posts');
    const users = typed.graph.query.bucket('users');

    expectTypeOf(posts.relationIdList)
      .parameter(1)
      .toEqualTypeOf<'comments' | 'meta.editors'>();
    expectTypeOf(users.relationIdList).parameter(1).toEqualTypeOf<never>();

    const done = typed.graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p2',
      relationPath: 'meta.editors',
      ids: ['u1']
    });
    expect(done).toBe(true);
    expect(posts.relationIdList('p2', 'meta.editors')).toEqual(['u1']);

    const calls = () => {
      typed.graph.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        // @ts-expect-error `tags` holds strings, it is not a list relation.
        relationPath: 'tags',
        ids: ['x']
      });
      typed.graph.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        // @ts-expect-error `author` is a single relation.
        relationPath: 'author',
        ids: ['x']
      });
    };
    expect(calls).toBeTypeOf('function');
  });
});
