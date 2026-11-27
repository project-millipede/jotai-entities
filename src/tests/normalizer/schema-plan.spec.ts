import { describe, expect, test } from 'vitest';
import { schema } from '../../normalizer';
import { compileEntity, compileSchema } from '../../normalizer/schema-plan';

/**
 * The compile step works out, once per definition, which fields of an
 * entity are relations and where they lead. Its result is the plan.
 *
 * 1. `compileEntity` gives the plan of one entity schema: its relation
 *    slots.
 * 2. `compileSchema` gives the plans of every bucket that can be reached
 *    from a root schema, by bucket name.
 * 3. A plan belongs to one definition object. A `define` puts a new
 *    definition in place, and the next plan is made from that one.
 */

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

describe('compileEntity: the relation slots of one entity schema', () => {
  test('an entity without relations has no slots', () => {
    const { user } = createSchemas();

    expect(compileEntity(user).slots).toEqual([]);
  });

  test('a single relation and a list relation', () => {
    const { user, comment, post } = createSchemas();

    const [author, comments] = compileEntity(post).slots;

    expect(author).toEqual({
      path: 'author',
      steps: [{ field: 'author' }],
      kind: 'single',
      target: user
    });
    expect(comments).toEqual({
      path: 'comments',
      steps: [{ field: 'comments' }],
      kind: 'list',
      target: comment
    });
    expect(author?.target).toBe(user);
    expect(comments?.target).toBe(comment);
  });

  test('a relation inside a plain object has a dotted path', () => {
    const { user, post } = createSchemas();

    const [, , editors, reviewer] = compileEntity(post).slots;

    expect(editors).toEqual({
      path: 'meta.editors',
      steps: [{ field: 'meta' }, { field: 'editors' }],
      kind: 'list',
      target: user
    });
    expect(reviewer).toEqual({
      path: 'meta.reviewer',
      steps: [{ field: 'meta' }, { field: 'reviewer' }],
      kind: 'single',
      target: user
    });
  });

  test('a relation inside a list of plain objects has an each step', () => {
    const { product, user, order } = createSchemas();

    const [, itemProduct, groupMembers] = compileEntity(order).slots;

    expect(itemProduct).toEqual({
      path: 'items[].product',
      steps: [{ field: 'items' }, { each: true }, { field: 'product' }],
      kind: 'single',
      target: product
    });
    expect(groupMembers).toEqual({
      path: 'groups[].members',
      steps: [{ field: 'groups' }, { each: true }, { field: 'members' }],
      kind: 'list',
      target: user
    });
  });

  test('a list of lists of entities has an each step for the outer list', () => {
    const { tag, order } = createSchemas();

    const [, , , grid] = compileEntity(order).slots;

    expect(grid).toEqual({
      path: 'grid[]',
      steps: [{ field: 'grid' }, { each: true }],
      kind: 'list',
      target: tag
    });
  });

  test('the slots come in the order of the definition', () => {
    const { post, order } = createSchemas();

    expect(compileEntity(post).slots.map(slot => slot.path)).toEqual([
      'author',
      'comments',
      'meta.editors',
      'meta.reviewer'
    ]);
    expect(compileEntity(order).slots.map(slot => slot.path)).toEqual([
      'tags',
      'items[].product',
      'groups[].members',
      'grid[]'
    ]);
  });

  test('an entity that points at itself has itself as the target', () => {
    const { comment } = createSchemas();

    const [, replies] = compileEntity(comment).slots;

    expect(replies?.path).toBe('replies');
    expect(replies?.kind).toBe('list');
    expect(replies?.target).toBe(comment);
  });

  test('a list schema without an element, and a field without a schema, give no slot', () => {
    const { user } = createSchemas();
    const post = schema<Post>().entity('posts', {
      author: undefined,
      comments: [],
      meta: { reviewer: user }
    });

    expect(compileEntity(post).slots.map(slot => slot.path)).toEqual([
      'meta.reviewer'
    ]);
  });

  test('the plan names the schema and the definition it was made from', () => {
    const { post } = createSchemas();

    const plan = compileEntity(post);

    expect(plan.schema).toBe(post);
    expect(plan.definition).toBe(post.definition);
  });
});

describe('compileEntity: a plan belongs to one definition', () => {
  test('asking again gives the same plan, not a new one', () => {
    const { post } = createSchemas();

    expect(compileEntity(post)).toBe(compileEntity(post));
  });

  test('after a define the plan is made from the new definition', () => {
    const user = schema<User>().entity('users');
    const before = compileEntity(user);

    user.define(self => ({ friends: [self] }));
    const after = compileEntity(user);

    expect(after).not.toBe(before);
    expect(after.definition).toBe(user.definition);
    expect(after.slots.map(slot => slot.path)).toEqual(['friends']);
    // The plan from before the define still says what it said.
    expect(before.slots).toEqual([]);
  });

  test('two schemas for one bucket each have their own plan', () => {
    const user = schema<User>().entity('users');
    const withFriends = schema<User>().entity('users', { friends: [user] });

    expect(compileEntity(user).slots).toEqual([]);
    expect(compileEntity(withFriends).slots.map(slot => slot.path)).toEqual([
      'friends'
    ]);
  });
});

describe('compileSchema: the plans of every bucket a root reaches', () => {
  test('every bucket reachable from a list root is known', () => {
    const { user, comment, post } = createSchemas();

    const plan = compileSchema([[post]]);

    expect(plan.entity('posts')).toBe(compileEntity(post));
    expect(plan.entity('comments')).toBe(compileEntity(comment));
    expect(plan.entity('users')).toBe(compileEntity(user));
  });

  test('a bucket no root reaches is not known', () => {
    const { post } = createSchemas();

    const plan = compileSchema([post]);

    expect(plan.entity('tags')).toBeUndefined();
    expect(plan.entity('not-a-bucket')).toBeUndefined();
  });

  test('an entity root, an object root and several roots', () => {
    const { user, tag, post } = createSchemas();

    expect(compileSchema([user]).entity('users')).toBe(compileEntity(user));
    expect(compileSchema([{ feed: [post], me: user }]).entity('posts')).toBe(
      compileEntity(post)
    );
    expect(compileSchema([user, tag]).entity('tags')).toBe(compileEntity(tag));
  });

  test('buckets behind a plain object and behind a list of objects are known', () => {
    const { product, user, tag, order } = createSchemas();

    const plan = compileSchema([order]);

    expect(plan.entity('products')).toBe(compileEntity(product));
    expect(plan.entity('users')).toBe(compileEntity(user));
    expect(plan.entity('tags')).toBe(compileEntity(tag));
  });

  test('schemas that point at each other end', () => {
    const user = schema<User>().entity('users');
    user.define(self => ({ friends: [self] }));

    const plan = compileSchema([user]);

    expect(plan.entity('users')).toBe(compileEntity(user));
  });

  test('of two schemas for one bucket, the one reached first is used', () => {
    const user = schema<User>().entity('users');
    const withFriends = schema<User>().entity('users', { friends: [user] });

    expect(compileSchema([user, withFriends]).entity('users')).toBe(
      compileEntity(user)
    );
    expect(compileSchema([withFriends, user]).entity('users')).toBe(
      compileEntity(withFriends)
    );
  });
});

describe('compileSchema: it follows a define', () => {
  test('a relation added with define is in the plan afterwards', () => {
    const user = schema<User>().entity('users');
    const plan = compileSchema([user]);
    const before = plan.entity('users');

    user.define(self => ({ friends: [self] }));
    const after = plan.entity('users');

    expect(before?.slots).toEqual([]);
    expect(after?.slots.map(slot => slot.path)).toEqual(['friends']);
    expect(after).toBe(compileEntity(user));
  });

  test('a bucket that a define makes reachable is known afterwards', () => {
    type Team = { id: string; lead?: User };
    const user = schema<User>().entity('users');
    const team = schema<Team>().entity('teams');
    const plan = compileSchema([team]);

    expect(plan.entity('users')).toBeUndefined();

    team.define({ lead: user });

    expect(plan.entity('users')).toBe(compileEntity(user));
  });

  test('without a define the same plans are handed out again', () => {
    const { post } = createSchemas();
    const plan = compileSchema([post]);

    expect(plan.entity('posts')).toBe(plan.entity('posts'));
    expect(plan.entity('comments')).toBe(plan.entity('comments'));
  });
});
