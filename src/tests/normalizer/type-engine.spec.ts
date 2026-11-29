import { describe, expect, expectTypeOf, test } from 'vitest';
import {
  denormalize,
  normalize,
  schema,
  type CircularMark,
  type Dictionary,
  type Entities,
  type EntityId,
  type EntitySchemaNode,
  type ExtractInputType,
  type ListRelationPath,
  type ListRelationPathsByBucket,
  type NormalizedEntities,
  type NormalizedResult,
  type SchemaNode,
  type ObjectSchemaNode
} from '../../normalizer';
import type {
  IsArray,
  IsEntity,
  IsObject,
  RouteSchema,
  SkipSelfReference
} from '../../normalizer/types/types.atomic';
import type {
  BucketKeyOf,
  BucketRecordOf,
  BucketValueOf,
  MergeBuckets
} from '../../normalizer/types/types.buckets';
import type { IsWideSchema } from '../../normalizer/types/types.common';
import type { InputOf } from '../../normalizer/types/types.shape';
import type { KeysOfUnion } from '../../utils/type-utils';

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
type TagSchema = typeof tagEntity;
type CommentSchema = typeof commentEntity;
type PostSchema = typeof postEntity;
type OrderSchema = typeof orderEntity;

type NormalizedUser = { id: string; name: string; friends?: string[] };
type NormalizedTag = { id: string; label: string };
type NormalizedVote = {
  id: string;
  sentiment: { voter: string; note?: string };
};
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

  test('a relation inside a nested object is followed', () => {
    type VoteSchema = typeof voteEntity;

    expectTypeOf<keyof NormalizedEntities<VoteSchema>>().toEqualTypeOf<
      'votes' | 'users'
    >();
    expectTypeOf<NormalizedEntities<VoteSchema>['votes']>().toEqualTypeOf<
      Dictionary<NormalizedVote>
    >();
  });

  test('a union of schemas is taken apart, one result per variant', () => {
    expectTypeOf<
      keyof NormalizedEntities<TagSchema | ProductSchemaForUnion>
    >().toEqualTypeOf<'tags' | 'products'>();
    expectTypeOf<ExtractInputType<PostSchema | UserSchema>>().toEqualTypeOf<
      Post | User
    >();
  });

  test('empty schemas reach no entity', () => {
    expectTypeOf<NormalizedEntities<[]>>().toEqualTypeOf<{}>();
    expectTypeOf<NormalizedEntities<{}>>().toEqualTypeOf<{}>();
    expectTypeOf<NormalizedResult<Feed, {}>>().toEqualTypeOf<Feed>();
    expectTypeOf<ExtractInputType<{}>>().toEqualTypeOf<{}>();
  });
});

type ProductSchemaForUnion = typeof productEntity;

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

  test('a schema type that contains itself compiles', () => {
    // `define()` never produces such a type; it has to be written by hand.
    // The circular mark is what ends the walk. Without it, or with the mark
    // checked in a way that still computes the walk, this line does not
    // compile ("excessively deep and possibly infinite").
    type Thread = { id: string; body: string; replies?: Thread[] };

    interface ThreadSchema extends EntitySchemaNode<
      Thread,
      'threads',
      { replies: (ThreadSchema & CircularMark)[] }
    > {}

    expectTypeOf<NormalizedEntities<ThreadSchema>>().toEqualTypeOf<{
      threads: Dictionary<{ id: string; body: string; replies?: string[] }>;
    }>();
    expectTypeOf<ListRelationPathsByBucket<ThreadSchema>>().toEqualTypeOf<{
      threads: 'replies';
    }>();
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

  test('an object schema with an open field list reaches no entity', () => {
    expectTypeOf<NormalizedEntities<ObjectSchemaNode>>().toEqualTypeOf<{}>();
    expectTypeOf<
      ListRelationPathsByBucket<ObjectSchemaNode>
    >().toEqualTypeOf<{}>();
  });

  test('denormalize accepts and returns the wide types', () => {
    // TEST-ONLY WIDENING, as in `types.spec.ts`: the parameter is typed
    // `SchemaNode` on purpose, to throw the schema's specific type away.
    const roundTrip = (wide: SchemaNode) => {
      const normalized = normalize([createPost()], wide);
      return denormalize(normalized.result, wide, normalized.entities);
    };
    const restored = roundTrip([postEntity]);

    expectTypeOf(restored).toEqualTypeOf<object>();
    expect(restored).toEqual([createPost()]);
  });
});

describe('type engine: a schema that is a type parameter', () => {
  test('its buckets are Entities, without the schema being known', () => {
    // Code that is generic over a schema hands the buckets on as `Entities`.
    // `NormalizedEntities` states that bound itself. Without it the compiler
    // looks into the type for every possible schema and gives up (TS2321,
    // excessive stack depth).
    const handOn = <S extends SchemaNode>(
      buckets: NormalizedEntities<S>
    ): Entities => buckets;

    const { entities } = normalize([createPost()], [postEntity]);

    expect(handOn<PostSchema[]>(entities)).toBe(entities);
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

  test('a definition declared as an interface, and a union-typed field', () => {
    interface DefinitionAsInterface {
      tags: TagSchema[];
      author: UserSchema;
    }

    expectTypeOf<
      ListRelationPath<DefinitionAsInterface>
    >().toEqualTypeOf<'tags'>();
    expectTypeOf<
      ListRelationPath<{ either: TagSchema[] | UserSchema }>
    >().toEqualTypeOf<'either'>();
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

describe('type engine: internal building blocks', () => {
  test('the detectors each recognise exactly one kind of schema', () => {
    interface AsInterface {
      feed: PostSchema[];
    }
    type Answers<S> = [IsEntity<S>, IsArray<S>, IsObject<S>];

    expectTypeOf<Answers<PostSchema>>().toEqualTypeOf<[true, false, false]>();
    expectTypeOf<Answers<PostSchema[]>>().toEqualTypeOf<[false, true, false]>();
    expectTypeOf<Answers<readonly [PostSchema]>>().toEqualTypeOf<
      [false, true, false]
    >();
    expectTypeOf<Answers<{ feed: PostSchema[] }>>().toEqualTypeOf<
      [false, false, true]
    >();
    expectTypeOf<Answers<{}>>().toEqualTypeOf<[false, false, true]>();
    expectTypeOf<Answers<AsInterface>>().toEqualTypeOf<[false, false, true]>();

    // A union of two kinds is none of them, and neither is `never`.
    expectTypeOf<Answers<PostSchema | PostSchema[]>>().toEqualTypeOf<
      [false, false, false]
    >();
    expectTypeOf<Answers<never>>().toEqualTypeOf<[false, false, false]>();
    expectTypeOf<Answers<string>>().toEqualTypeOf<[false, false, false]>();
  });

  test('the router picks the result that belongs to the kind', () => {
    type Route<S> = RouteSchema<S, 'entity', 'list', 'object'>;

    expectTypeOf<Route<PostSchema>>().toEqualTypeOf<'entity'>();
    expectTypeOf<Route<PostSchema[]>>().toEqualTypeOf<'list'>();
    expectTypeOf<Route<{ feed: PostSchema[] }>>().toEqualTypeOf<'object'>();
    expectTypeOf<Route<string>>().toEqualTypeOf<never>();
    expectTypeOf<Route<PostSchema | PostSchema[]>>().toEqualTypeOf<never>();
  });

  test('the self-reference filter drops a marked schema and nothing else', () => {
    type Self = CommentSchema['definition']['replies'][number];

    expectTypeOf<SkipSelfReference<Self>>().toEqualTypeOf<never>();
    expectTypeOf<
      SkipSelfReference<CommentSchema>
    >().toEqualTypeOf<CommentSchema>();

    // A list OF marked schemas is not itself marked; its element is.
    expectTypeOf<SkipSelfReference<Self[]>>().toEqualTypeOf<Self[]>();
  });

  test('the some-schema check tells a wide schema from an empty definition', () => {
    expectTypeOf<IsWideSchema<SchemaNode>>().toEqualTypeOf<true>();
    expectTypeOf<IsWideSchema<unknown>>().toEqualTypeOf<true>();
    expectTypeOf<IsWideSchema<object>>().toEqualTypeOf<true>();

    // `{}` accepts every schema as well, but it is a specific schema: an
    // entity without relations.
    expectTypeOf<IsWideSchema<{}>>().toEqualTypeOf<false>();
    expectTypeOf<IsWideSchema<PostSchema>>().toEqualTypeOf<false>();
    expectTypeOf<IsWideSchema<PostSchema[]>>().toEqualTypeOf<false>();
    expectTypeOf<IsWideSchema<ObjectSchemaNode>>().toEqualTypeOf<false>();
  });

  test('an entity schema carries its data type', () => {
    expectTypeOf<InputOf<PostSchema>>().toEqualTypeOf<Post>();
    expectTypeOf<InputOf<UserSchema>>().toEqualTypeOf<User>();
  });

  test('keys of every member of a union', () => {
    type Variants = { a: 1 } | { b: 2; c: 3 };

    // Plain `keyof` yields only the keys all members share.
    expectTypeOf<keyof Variants>().toEqualTypeOf<never>();
    expectTypeOf<KeysOfUnion<Variants>>().toEqualTypeOf<'a' | 'b' | 'c'>();
    expectTypeOf<KeysOfUnion<{ a: 1 }>>().toEqualTypeOf<'a'>();
    expectTypeOf<KeysOfUnion<never>>().toEqualTypeOf<never>();
  });

  test('single-bucket records merge into one object', () => {
    type Buckets =
      | Record<'posts', Dictionary<NormalizedPost>>
      | Record<'users', Dictionary<NormalizedUser>>;

    expectTypeOf<BucketKeyOf<Buckets>>().toEqualTypeOf<'posts' | 'users'>();
    expectTypeOf<BucketRecordOf<Buckets, 'users'>>().toEqualTypeOf<
      Record<'users', Dictionary<NormalizedUser>>
    >();
    expectTypeOf<BucketRecordOf<Buckets, 'votes'>>().toEqualTypeOf<never>();
    expectTypeOf<BucketValueOf<Buckets, 'users'>>().toEqualTypeOf<
      Dictionary<NormalizedUser>
    >();
    expectTypeOf<MergeBuckets<Buckets>>().toEqualTypeOf<{
      posts: Dictionary<NormalizedPost>;
      users: Dictionary<NormalizedUser>;
    }>();

    // No buckets is an empty object, not `never`.
    expectTypeOf<MergeBuckets<never>>().toEqualTypeOf<{}>();

    // The values need not be dictionaries: relation paths merge the same way.
    expectTypeOf<
      MergeBuckets<Record<'posts', 'comments'> | Record<'users', never>>
    >().toEqualTypeOf<{ posts: 'comments'; users: never }>();
  });
});
