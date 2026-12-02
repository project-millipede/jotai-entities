import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createSchemaBoundGraphAdapter } from '../../adapter';
import { createTypedGraphAdapter } from '../../adapter/core/typed-walk-bound';
import { createRelationResolver } from '../../adapter/common/schema-relations';
import { schema as realSchema } from '../../normalizer';
import type { Dictionary } from '../../normalizer';
import { listOf, schema } from '../../normalizer/typed-walk';
import type { Forms, BuilderSchema } from '../../normalizer/typed-walk';
import { describeSteps } from '../shared/describe-steps';

/**
 * The adapter on top of typed steps, held against the adapter on top of
 * the real schemas: same data in, same store content out.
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

const realUser = realSchema<User>().entity('users');
const realComment = realSchema<Comment>().entity('comments', {
  author: realUser
});
const realPost = realSchema<Post>().entity('posts', {
  author: realUser,
  comments: [realComment],
  meta: { editors: [realUser] }
});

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

const createBoth = () => {
  const typed = createTypedGraphAdapter({
    store: createStore(),
    root: listOf(post)
  });
  const real = createSchemaBoundGraphAdapter({
    store: createStore(),
    schema: [realPost]
  });

  return { typed, real };
};

describe('typed walk: the adapter on typed steps', () => {
  test('a typed step describes its buckets as the schema plan does', () => {
    const described = describeSteps([listOf(post)]);
    const resolver = createRelationResolver([[realPost]]);

    expect([...described.keys()].sort()).toEqual(['comments', 'posts', 'users']);
    expect(described.get('posts')).toEqual(resolver('posts')?.listPaths);
    expect(described.get('comments')).toEqual(resolver('comments')?.listPaths);
    expect(described.get('users')).toEqual(resolver('users')?.listPaths);
    expect(described.get('posts')).toEqual(['comments', 'meta.editors']);
  });

  test('the same data gives the same store content', () => {
    const { typed, real } = createBoth();

    const typedPayload = typed.ingest(createPosts());
    const realPayload = real.ingest(createPosts());

    expect(typedPayload.result).toEqual(realPayload.result);
    expect(typed.graph.query.result()).toEqual(real.graph.query.result());

    const typedPosts = typed.graph.query.bucket('posts');
    const realPosts = real.graph.query.bucket('posts');
    expect(typedPosts.idList()).toEqual(realPosts.idList());
    expect(typedPosts.entityRecord('p1')).toEqual(realPosts.entityRecord('p1'));
    expect(typedPosts.entityRecord('p2')).toEqual(realPosts.entityRecord('p2'));
    expect(typedPosts.relationIdList('p1', 'comments')).toEqual(
      realPosts.relationIdList('p1', 'comments')
    );
    expect(typedPosts.relationIdList('p1', 'meta.editors')).toEqual(
      realPosts.relationIdList('p1', 'meta.editors')
    );

    const typedUsers = typed.graph.query.bucket('users');
    const realUsers = real.graph.query.bucket('users');
    expect(typedUsers.idList()).toEqual(realUsers.idList());
    expect(typedUsers.entityRecord('u2')).toEqual(realUsers.entityRecord('u2'));

    const typedComments = typed.graph.query.bucket('comments');
    const realComments = real.graph.query.bucket('comments');
    expect(typedComments.idList()).toEqual(realComments.idList());
    expect(typedComments.entityRecord('c1')).toEqual(
      realComments.entityRecord('c1')
    );
  });

  test('the store keeps each list relation as a list of its own', () => {
    const { typed, real } = createBoth();
    typed.ingest(createPosts());
    real.ingest(createPosts());

    const typedSelectors = typed.graph.selectors;
    const realSelectors = real.graph.selectors;

    const typedPaths = typed.graph.store.get(
      typedSelectors.relationPathListAtom('posts', 'p1')
    );
    const realPaths = real.graph.store.get(
      realSelectors.relationPathListAtom('posts', 'p1')
    );
    expect(typedPaths).toEqual(realPaths);
    expect(typedPaths).toEqual(['comments', 'meta.editors']);

    const typedFields = typed.graph.store.get(
      typedSelectors.entityFieldsAtom('posts', 'p1')
    );
    const realFields = real.graph.store.get(
      realSelectors.entityFieldsAtom('posts', 'p1')
    );
    expect(typedFields).toEqual(realFields);
    expect(typedFields).toEqual({
      id: 'p1',
      title: 'Hello world',
      tags: ['a', 'b'],
      author: 'u1',
      meta: { note: 'draft' }
    });
  });

  test('the buckets, the entities and the result are typed from the steps', () => {
    const { typed } = createBoth();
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
    const { typed } = createBoth();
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

  test('the fields of an entity are typed without its list relations', () => {
    const { typed } = createBoth();
    typed.ingest(createPosts());

    const fields = typed.graph.store.get(
      typed.graph.selectors.entityFieldsAtom('posts', 'p1')
    );

    const note: string | undefined = fields?.meta.note;
    expect(note).toBe('draft');

    const calls = () => {
      // @ts-expect-error The list relation is not among the fields.
      return fields?.comments;
    };
    expect(calls()).toBeUndefined();
  });

  test('reading back out of a payload gives the data', () => {
    const { typed } = createBoth();
    const { result, entities } = typed.ingest(createPosts());

    const back: Post[] = typed.denormalize(result, entities);
    expect(back).toEqual(createPosts());
  });

  test('a bucket the steps do not describe is rejected at run time', () => {
    const { typed, real } = createBoth();

    const typedCall = () =>
      // @ts-expect-error `drafts` is not a bucket of the schema.
      typed.graph.crud.read({ bucketKey: 'drafts', id: 'd1' });
    // Today's schema-bound adapter accepts any bucket name in its types.
    const realCall = () =>
      real.graph.crud.read({ bucketKey: 'drafts', id: 'd1' });

    expect(typedCall).toThrow(TypeError);
    expect(realCall).toThrow(TypeError);
  });
});

describe('typed walk: an adapter asks for a step that creates what it needs', () => {
  type Draft = { id: string };
  type Drafts = Record<'drafts', Dictionary<Draft>>;

  // A user step, seen as needing a bucket that nothing creates.
  const seenNeeding =
    <P extends Forms, Needs, Buckets, Paths>(
      step: BuilderSchema<P, Needs, Buckets, Paths>
    ) =>
    <More>(): BuilderSchema<P, Needs & More, Buckets, Paths> =>
      step;
  const wideUser = seenNeeding(user)<Drafts>();

  test('such a view is refused as the root of an adapter', () => {
    const calls = () => {
      // @ts-expect-error The view needs `drafts`; nothing creates it.
      createTypedGraphAdapter({ store: createStore(), root: wideUser });
    };
    expect(calls).toBeTypeOf('function');
  });

  test('a step cannot be seen as having more list paths than it has', () => {
    const seenWithPaths =
      <P extends Forms, Needs, Buckets, Paths>(
        step: BuilderSchema<P, Needs, Buckets, Paths>
      ) =>
      <More>(): BuilderSchema<P, Needs, Buckets, Paths & More> =>
        // @ts-expect-error The step does not have the paths `More`.
        step;
    expect(seenWithPaths).toBeTypeOf('function');
  });
});
