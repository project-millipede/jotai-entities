import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  normalize,
  schema,
  type Dictionary,
  type Entities,
  type EntityId,
  type ExtractInputType,
  type ListRelationPath,
  type ListRelationPathsByBucket,
  type NormalizedEntities,
  type NormalizedResult,
  type SchemaNode,
  type ObjectSchemaNode
} from '../../normalizer';

/**
 * Type-level regression tests for the type engine in `normalizer/types`.
 *
 * Each `describe` block pins down one thing the engine has to get right. Most
 * of them were found by comparing two versions of the engine case by case, and
 * each was once wrong or unguarded.
 *
 * The `expectTypeOf` lines assert nothing at runtime; they are enforced by
 * `pnpm typecheck`, which compiles this folder. Vitest alone does not
 * typecheck, so a green `pnpm test` says nothing about them.
 */

type User = { id: string; name: string; friends?: User[] };

type Tag = { id: string; label: string };

type Vote = { id: string; sentiment: { voter: User; note?: string } };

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
  tags: Tag[];
  author: User;
  comments: Comment[];
};

type Product = { id: string; name: string };

type Order = {
  id: string;
  items: { product: Product; quantity: number }[];
  meta: { reviewers: User[]; owner: User };
  tags: Tag[];
};

const userEntity = schema<User>()
  .entity('users', {})
  .define(self => ({ friends: [self] }));
const tagEntity = schema<Tag>().entity('tags', {});
const productEntity = schema<Product>().entity('products', {});
const voteEntity = schema<Vote>().entity('votes', {
  sentiment: { voter: userEntity }
});
const commentEntity = schema<Comment>()
  .entity('comments', { author: userEntity, votes: [voteEntity] })
  .define(self => ({ replies: [self] }));
const postEntity = schema<Post>().entity('posts', {
  tags: [tagEntity],
  author: userEntity,
  comments: [commentEntity]
});
const orderEntity = schema<Order>().entity('orders', {
  items: [{ product: productEntity }],
  meta: { reviewers: [userEntity], owner: userEntity },
  tags: [tagEntity]
});

type UserSchema = typeof userEntity;
type CommentSchema = typeof commentEntity;
type PostSchema = typeof postEntity;
type OrderSchema = typeof orderEntity;

type NormalizedUser = { id: string; name: string; friends?: string[] };
type NormalizedTag = { id: string; label: string };
type NormalizedComment = {
  id: string;
  body: string;
  author: string;
  votes: string[];
  replies?: string[];
};
type NormalizedPost = {
  id: string;
  title: string;
  tags: string[];
  author: string;
  comments: string[];
};

type Feed = { feed: Post[]; me: User; note: string; maybe?: User };
type FeedSchema = { feed: PostSchema[]; me: UserSchema; maybe?: UserSchema };

const ada: User = { id: 'u1', name: 'Ada' };

const createPost = (): Post => ({
  id: 'p1',
  title: 'Post 1',
  tags: [{ id: 't1', label: 'news' }],
  author: ada,
  comments: [{ id: 'c1', body: 'first', author: ada, votes: [] }]
});

describe('type engine: the three kinds of schema', () => {
  test('an entity schema gives its bucket and every bucket it refers to', () => {
    expectTypeOf<keyof NormalizedEntities<PostSchema>>().toEqualTypeOf<
      'posts' | 'tags' | 'users' | 'comments' | 'votes'
    >();
    expectTypeOf<NormalizedEntities<PostSchema>['posts']>().toEqualTypeOf<
      Dictionary<NormalizedPost>
    >();
    expectTypeOf<NormalizedResult<Post, PostSchema>>().toEqualTypeOf<string>();
    expectTypeOf<ExtractInputType<PostSchema>>().toEqualTypeOf<Post>();
  });

  test('a list schema contributes what its element schema does', () => {
    expectTypeOf<NormalizedEntities<PostSchema[]>>().toEqualTypeOf<
      NormalizedEntities<PostSchema>
    >();
    expectTypeOf<NormalizedResult<Post[], PostSchema[]>>().toEqualTypeOf<
      string[]
    >();
    expectTypeOf<ExtractInputType<PostSchema[]>>().toEqualTypeOf<Post[]>();

    // A readonly tuple is a list schema too, and comes out as a plain list.
    expectTypeOf<
      NormalizedResult<readonly [Post], readonly [PostSchema]>
    >().toEqualTypeOf<string[]>();
    expectTypeOf<ExtractInputType<readonly [PostSchema]>>().toEqualTypeOf<
      Post[]
    >();
  });

  test('a plain object schema is handled field by field', () => {
    expectTypeOf<keyof NormalizedEntities<FeedSchema>>().toEqualTypeOf<
      'posts' | 'tags' | 'users' | 'comments' | 'votes'
    >();

    // Fields the schema names are normalized, `note` is left alone, and the
    // optional field stays optional.
    expectTypeOf<NormalizedResult<Feed, FeedSchema>>().toEqualTypeOf<{
      feed: string[];
      me: string;
      note: string;
      maybe?: string;
    }>();
    expectTypeOf<ExtractInputType<FeedSchema>>().toEqualTypeOf<{
      feed: Post[];
      me: User;
      maybe?: User;
    }>();
  });
});

describe('type engine: cases that were once wrong', () => {
  test('an entity with a single AND a list relation keeps its nested buckets', () => {
    // The field schemas of such a definition form a union of an entity schema
    // and a list schema. Judged as a whole that union is none of the three
    // kinds, and every nested bucket was lost.
    type Mixed = { id: string; author: User; tags: Tag[] };
    const mixedEntity = schema<Mixed>().entity('mixeds', {
      author: userEntity,
      tags: [tagEntity]
    });

    expectTypeOf<keyof NormalizedEntities<typeof mixedEntity>>().toEqualTypeOf<
      'mixeds' | 'users' | 'tags'
    >();

    const normalized = normalize(
      { id: 'm1', author: ada, tags: [{ id: 't1', label: 'news' }] },
      mixedEntity
    );

    expectTypeOf(normalized.entities.tags['t1']).toEqualTypeOf<
      NormalizedTag | undefined
    >();
    expect(Object.keys(normalized.entities).sort()).toEqual([
      'mixeds',
      'tags',
      'users'
    ]);
  });

  test('an object schema declared as an interface is a schema', () => {
    // An interface cannot be read with any key, which is what the object test
    // once asked for. It was no schema at all then: everything was `never`.
    interface FeedSchemaAsInterface {
      feed: PostSchema[];
      me: UserSchema;
    }

    expectTypeOf<
      keyof NormalizedEntities<FeedSchemaAsInterface>
    >().toEqualTypeOf<'posts' | 'tags' | 'users' | 'comments' | 'votes'>();
    expectTypeOf<
      NormalizedResult<Feed, FeedSchemaAsInterface>
    >().toEqualTypeOf<{
      feed: string[];
      me: string;
      note: string;
      maybe?: User;
    }>();
    expectTypeOf<ExtractInputType<FeedSchemaAsInterface>>().toEqualTypeOf<{
      feed: Post[];
      me: User;
    }>();

    // The same schema written as a type alias gives the same types, and can
    // be passed to `normalize`.
    type FeedSchemaAsAlias = { feed: PostSchema[]; me: UserSchema };

    expectTypeOf<NormalizedEntities<FeedSchemaAsInterface>>().toEqualTypeOf<
      NormalizedEntities<FeedSchemaAsAlias>
    >();

    const feedSchema: FeedSchemaAsAlias = {
      feed: [postEntity],
      me: userEntity
    };
    const normalized = normalize(
      { feed: [createPost()], me: ada, note: 'hello' },
      feedSchema
    );

    expectTypeOf(normalized.result.feed).toEqualTypeOf<string[]>();
    expect(normalized.result).toEqual({
      feed: ['p1'],
      me: 'u1',
      note: 'hello'
    });
  });

  test('a self-reference built with define adds no second shape', () => {
    // Inside `define(self => ...)`, `self` is the schema as it was BEFORE that
    // call. If that outdated copy were walked like any other schema, the
    // bucket would get a second shape in which `replies` is still `Comment[]`.
    expectTypeOf<NormalizedEntities<CommentSchema>['comments']>().toEqualTypeOf<
      Dictionary<NormalizedComment>
    >();
    expectTypeOf<NormalizedEntities<UserSchema>['users']>().toEqualTypeOf<
      Dictionary<NormalizedUser>
    >();
  });
});

describe('type engine: a schema known only as "some schema"', () => {
  test('every entry point gives its widest honest type', () => {
    expectTypeOf<NormalizedEntities<SchemaNode>>().toEqualTypeOf<Entities>();
    expectTypeOf<NormalizedResult<Post[], SchemaNode>>().toEqualTypeOf<
      EntityId | object | undefined
    >();
    expectTypeOf<ExtractInputType<SchemaNode>>().toEqualTypeOf<object>();
    expectTypeOf<ListRelationPathsByBucket<SchemaNode>>().toEqualTypeOf<
      Record<string, string>
    >();

    // An untyped schema and a list of "some schema" are the same case.
    expectTypeOf<NormalizedEntities<unknown>>().toEqualTypeOf<Entities>();
    expectTypeOf<ExtractInputType<SchemaNode[]>>().toEqualTypeOf<object[]>();
  });
});

describe('type engine: list relation paths', () => {
  test('paths of one definition', () => {
    // A list of entities counts, a single entity does not.
    expectTypeOf<ListRelationPath<PostSchema['definition']>>().toEqualTypeOf<
      'tags' | 'comments'
    >();

    // A self-reference is a list relation like any other.
    expectTypeOf<ListRelationPath<CommentSchema['definition']>>().toEqualTypeOf<
      'votes' | 'replies'
    >();

    // A plain object is entered and its paths are dotted. A list of plain
    // objects (`items`) has no path per element.
    expectTypeOf<ListRelationPath<OrderSchema['definition']>>().toEqualTypeOf<
      'tags' | 'meta.reviewers'
    >();

    expectTypeOf<ListRelationPath<{}>>().toEqualTypeOf<never>();
    expectTypeOf<ListRelationPath<ObjectSchemaNode>>().toEqualTypeOf<string>();
  });

  test('paths of every bucket a schema reaches', () => {
    expectTypeOf<ListRelationPathsByBucket<PostSchema[]>>().toEqualTypeOf<{
      posts: 'tags' | 'comments';
      tags: never;
      users: 'friends';
      comments: 'votes' | 'replies';
      votes: never;
    }>();

    // The same from an object schema at the root.
    expectTypeOf<
      ListRelationPathsByBucket<{ feed: PostSchema[]; me: UserSchema }>
    >().toEqualTypeOf<ListRelationPathsByBucket<PostSchema[]>>();

    expectTypeOf<ListRelationPathsByBucket<OrderSchema>>().toEqualTypeOf<{
      orders: 'tags' | 'meta.reviewers';
      products: never;
      users: 'friends';
      tags: never;
    }>();

    expectTypeOf<ListRelationPathsByBucket<{}>>().toEqualTypeOf<{}>();
  });
});
