import { describe, expect, test } from 'vitest';
import { createPlanResolver } from '../../adapter/common/schema-relations';
import { schema } from '../../normalizer';
import { prepareSchemasOf } from '../../normalizer/schema-plan';
import type { EntityPlan } from '../../normalizer/schema-plan';
import type { EntitySchemaNode } from '../../normalizer/types';

/**
 * The compile step works out, once per definition, which fields of an
 * entity are relations and where they lead. Its result is the plan.
 *
 * 1. `schema.plan` is the plan of one entity schema: its relation slots.
 *    It is there once the schema is locked.
 * 2. `createPlanResolver` gives the plan of every bucket that can be
 *    reached from the roots, by bucket name.
 * 3. A plan belongs to one definition object: the one the schema had
 *    when it was locked (`plan-on-schema.spec.ts`).
 */

/**
 * The plan of a schema, for a test that looks at one plan on its own.
 *
 * A plan is there once its schema is locked. `normalize`, `denormalize`
 * and the adapter lock the schemas they reach; a test that reads a plan
 * without any of them locks the schema here.
 *
 * @param entitySchema The entity schema.
 * @returns Its plan.
 *
 * @example
 * planOf(post).slots.map(slot => slot.path); // ['author', 'comments']
 */
const planOf = (entitySchema: EntitySchemaNode): EntityPlan => {
  entitySchema.lockDefinition();

  return entitySchema.plan;
};

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string };
type Product = { id: string; name: string };
type Comment = { id: string; body: string; author: User; replies?: Comment[] };
type Post = {
  id: string;
  title: string;
  author: User;
  comments: Comment[];
  meta: { editors: User[]; reviewer: User };
};
type Order = {
  id: string;
  tags: Tag[];
  items: { quantity: number; product: Product }[];
  groups: { members: User[] }[];
  grid: Tag[][];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const product = schema<Product>().entity('products');
  const comment = schema<Comment>()
    .entity('comments', { author: user })
    .define(self => ({ replies: [self] }));
  const post = schema<Post>().entity('posts', {
    author: user,
    comments: [comment],
    meta: { editors: [user], reviewer: user }
  });
  const order = schema<Order>().entity('orders', {
    tags: [tag],
    items: [{ product }],
    groups: [{ members: [user] }],
    grid: [[tag]]
  });

  return { user, tag, product, comment, post, order };
};

describe('plan: the relation slots of one entity schema', () => {
  test('an entity without relations has no slots', () => {
    const { user } = createSchemas();

    expect(planOf(user).slots).toEqual([]);
  });

  test('a single relation and a list relation', () => {
    const { user, comment, post } = createSchemas();

    const [author, comments] = planOf(post).slots;

    expect(author).toEqual({
      path: 'author',
      steps: [{ field: 'author' }],
      kind: 'entity',
      target: user
    });
    expect(comments).toEqual({
      path: 'comments',
      steps: [{ field: 'comments' }],
      kind: 'entityList',
      target: comment
    });
    expect(author?.target).toBe(user);
    expect(comments?.target).toBe(comment);
  });

  test('a relation inside a plain object has a dotted path', () => {
    const { user, post } = createSchemas();

    const [, , editors, reviewer] = planOf(post).slots;

    expect(editors).toEqual({
      path: 'meta.editors',
      steps: [{ field: 'meta' }, { field: 'editors' }],
      kind: 'entityList',
      target: user
    });
    expect(reviewer).toEqual({
      path: 'meta.reviewer',
      steps: [{ field: 'meta' }, { field: 'reviewer' }],
      kind: 'entity',
      target: user
    });
  });

  test('a relation inside a list of plain objects has an each step', () => {
    const { product, user, order } = createSchemas();

    const [, itemProduct, groupMembers] = planOf(order).slots;

    expect(itemProduct).toEqual({
      path: 'items[].product',
      steps: [{ field: 'items' }, { each: true }, { field: 'product' }],
      kind: 'entity',
      target: product
    });
    expect(groupMembers).toEqual({
      path: 'groups[].members',
      steps: [{ field: 'groups' }, { each: true }, { field: 'members' }],
      kind: 'entityList',
      target: user
    });
  });

  test('a list of lists of entities has an each step for the outer list', () => {
    const { tag, order } = createSchemas();

    const [, , , grid] = planOf(order).slots;

    expect(grid).toEqual({
      path: 'grid[]',
      steps: [{ field: 'grid' }, { each: true }],
      kind: 'entityList',
      target: tag
    });
  });

  test('the slots come in the order of the definition', () => {
    const { post, order } = createSchemas();

    expect(planOf(post).slots.map(slot => slot.path)).toEqual([
      'author',
      'comments',
      'meta.editors',
      'meta.reviewer'
    ]);
    expect(planOf(order).slots.map(slot => slot.path)).toEqual([
      'tags',
      'items[].product',
      'groups[].members',
      'grid[]'
    ]);
  });

  test('an entity that points at itself has itself as the target', () => {
    const { comment } = createSchemas();

    const [, replies] = planOf(comment).slots;

    expect(replies?.path).toBe('replies');
    expect(replies?.kind).toBe('entityList');
    expect(replies?.target).toBe(comment);
  });

  test('a list schema without an element, and a field without a schema, give no slot', () => {
    const { user } = createSchemas();
    const post = schema<Post>().entity('posts', {
      author: undefined,
      comments: [],
      meta: { reviewer: user }
    });

    expect(planOf(post).slots.map(slot => slot.path)).toEqual([
      'meta.reviewer'
    ]);
  });

  test('the plan names the schema and the definition it was made from', () => {
    const { post } = createSchemas();

    const plan = planOf(post);

    expect(plan.schema).toBe(post);
    expect(plan.definition).toBe(post.definition);
  });
});

describe('plan: a plan belongs to one definition', () => {
  test('asking again gives the same plan, not a new one', () => {
    const { post } = createSchemas();

    expect(planOf(post)).toBe(planOf(post));
  });

  test('two schemas for one bucket each have their own plan', () => {
    const user = schema<User>().entity('users');
    const withFriends = schema<User>().entity('users', { friends: [user] });

    expect(planOf(user).slots).toEqual([]);
    expect(planOf(withFriends).slots.map(slot => slot.path)).toEqual([
      'friends'
    ]);
  });
});

describe('createPlanResolver: the plans of every bucket a root reaches', () => {
  test('every bucket reachable from a list root is known', () => {
    const { user, comment, post } = createSchemas();

    const resolver = createPlanResolver([prepareSchemasOf([post])]);

    expect(resolver('posts')).toBe(planOf(post));
    expect(resolver('comments')).toBe(planOf(comment));
    expect(resolver('users')).toBe(planOf(user));
  });

  test('a bucket no root reaches is not known', () => {
    const { post } = createSchemas();

    const resolver = createPlanResolver([prepareSchemasOf(post)]);

    expect(resolver('tags')).toBeUndefined();
    expect(resolver('not-a-bucket')).toBeUndefined();
  });

  test('an entity root, an object root and several roots', () => {
    const { user, tag, post } = createSchemas();

    expect(createPlanResolver([prepareSchemasOf(user)])('users')).toBe(
      planOf(user)
    );
    expect(
      createPlanResolver([prepareSchemasOf({ feed: [post], me: user })])(
        'posts'
      )
    ).toBe(planOf(post));
    expect(
      createPlanResolver([prepareSchemasOf(user), prepareSchemasOf(tag)])(
        'tags'
      )
    ).toBe(planOf(tag));
  });

  test('buckets behind a plain object and behind a list of objects are known', () => {
    const { product, user, tag, order } = createSchemas();

    const resolver = createPlanResolver([prepareSchemasOf(order)]);

    expect(resolver('products')).toBe(planOf(product));
    expect(resolver('users')).toBe(planOf(user));
    expect(resolver('tags')).toBe(planOf(tag));
  });

  test('schemas that point at each other end', () => {
    const user = schema<User>().entity('users');
    user.define(self => ({ friends: [self] }));

    const resolver = createPlanResolver([prepareSchemasOf(user)]);

    expect(resolver('users')).toBe(planOf(user));
  });

  test('of two schemas for one bucket, the one reached first is used', () => {
    const user = schema<User>().entity('users');
    const withFriends = schema<User>().entity('users', { friends: [user] });

    expect(
      createPlanResolver([
        prepareSchemasOf(user),
        prepareSchemasOf(withFriends)
      ])('users')
    ).toBe(planOf(user));
    expect(
      createPlanResolver([
        prepareSchemasOf(withFriends),
        prepareSchemasOf(user)
      ])('users')
    ).toBe(planOf(withFriends));
  });
});

describe('createPlanResolver: it follows a define', () => {
  test('without a define the same plans are handed out again', () => {
    const { post } = createSchemas();
    const resolver = createPlanResolver([prepareSchemasOf(post)]);

    expect(resolver('posts')).toBe(resolver('posts'));
    expect(resolver('comments')).toBe(resolver('comments'));
  });
});
