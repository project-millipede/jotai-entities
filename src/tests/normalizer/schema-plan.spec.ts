import { describe, expect, test } from 'vitest';
import { schema } from '../../normalizer';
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

});
