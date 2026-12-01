import { describe, expect, test } from 'vitest';
import { schema } from '../../normalizer';
import { compileNode } from '../../normalizer/schema-plan';
import type {
  EntityPlan,
  PlanField,
  PlanNode
} from '../../normalizer/schema-plan';
import type { EntitySchemaNode } from '../../normalizer/types';

/**
 * Next to its slots, a plan holds its schema as a tree of plan nodes. The
 * tree is what `normalize` and `denormalize` follow.
 *
 * 1. `compileNode` gives the plan node of any schema node. There are four
 *    kinds: `entity`, `entityList`, `plainList` and `plainObject`.
 * 2. The tree holds everything the schema declares, also a branch without
 *    a relation in it. The slots are the relations of that tree.
 * 3. `schema.plan.fields` are the fields of the definition, each
 *    with its node.
 */

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string };
type Product = { id: string; name: string };
type Order = {
  id: string;
  customer?: User;
  tags?: Tag[];
  meta?: { text?: string; editors?: User[]; reviewer?: User };
  items?: { quantity?: number; product?: Product; alt?: Product }[];
  grid?: Tag[][];
};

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

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const product = schema<Product>().entity('products');
  const order = schema<Order>().entity('orders', {
    customer: user,
    tags: [tag],
    meta: { editors: [user], reviewer: user },
    items: [{ product, alt: product }],
    grid: [[tag]]
  });

  return { user, tag, product, order };
};

/**
 * The node a list of field names leads to, going through `plainObject`
 * nodes.
 *
 * @param fields The fields to start from.
 * @param names The field names, outermost first.
 * @returns The node, or `undefined` when a name is not there.
 *
 * @example
 * nodeAt(planOf(order).fields, ['meta', 'editors']);
 * // { kind: 'entityList', target: user }
 */
const nodeAt = (
  fields: readonly PlanField[],
  names: readonly string[]
): PlanNode | undefined => {
  const [name, ...rest] = names;
  const node = fields.find(entry => entry.field === name)?.node;

  if (rest.length === 0 || node === undefined) {
    return node;
  }

  return node.kind === 'plainObject' ? nodeAt(node.fields, rest) : undefined;
};

describe('compileNode: the plan node of a schema node', () => {
  test('an entity schema is an entity node', () => {
    const { user } = createSchemas();

    const node = compileNode(user);

    expect(node).toEqual({ kind: 'entity', target: user });
    expect(node.kind === 'entity' && node.target).toBe(user);
  });

  test('a list of entities is an entityList node', () => {
    const { tag } = createSchemas();

    expect(compileNode([tag])).toEqual({ kind: 'entityList', target: tag });
  });

  test('a list of anything else is a plainList node around the node of its element', () => {
    const { tag, product } = createSchemas();

    expect(compileNode([{ product }])).toEqual({
      kind: 'plainList',
      element: {
        kind: 'plainObject',
        fields: [
          { field: 'product', node: { kind: 'entity', target: product } }
        ]
      }
    });
    expect(compileNode([[tag]])).toEqual({
      kind: 'plainList',
      element: { kind: 'entityList', target: tag }
    });
  });

  test('a list schema without an element is a plainList node without an element', () => {
    expect(compileNode([])).toEqual({ kind: 'plainList', element: undefined });
  });

  test('a plain object is a plainObject node, in the order of the schema', () => {
    const { user, tag } = createSchemas();

    expect(compileNode({ me: user, tags: [tag] })).toEqual({
      kind: 'plainObject',
      fields: [
        { field: 'me', node: { kind: 'entity', target: user } },
        { field: 'tags', node: { kind: 'entityList', target: tag } }
      ]
    });
  });

  test('a field without a schema is left out', () => {
    const { user } = createSchemas();

    expect(compileNode({ me: user, other: undefined })).toEqual({
      kind: 'plainObject',
      fields: [{ field: 'me', node: { kind: 'entity', target: user } }]
    });
  });

  test('a branch without a relation in it is in the tree all the same', () => {
    expect(compileNode({ info: {}, notes: [], rows: [{}] })).toEqual({
      kind: 'plainObject',
      fields: [
        { field: 'info', node: { kind: 'plainObject', fields: [] } },
        { field: 'notes', node: { kind: 'plainList', element: undefined } },
        {
          field: 'rows',
          node: {
            kind: 'plainList',
            element: { kind: 'plainObject', fields: [] }
          }
        }
      ]
    });
  });
});

describe('plan: the fields of a plan', () => {
  test('the fields of the definition, in its order, each with its node', () => {
    const { order } = createSchemas();

    const { fields } = planOf(order);

    expect(fields.map(entry => entry.field)).toEqual([
      'customer',
      'tags',
      'meta',
      'items',
      'grid'
    ]);
    expect(fields.map(entry => entry.node.kind)).toEqual([
      'entity',
      'entityList',
      'plainObject',
      'plainList',
      'plainList'
    ]);
  });

  test('an entity without relations has no fields', () => {
    const { tag } = createSchemas();

    expect(planOf(tag).fields).toEqual([]);
  });

  test('a slot behind field steps and the node at that place say the same', () => {
    const { user, tag, order } = createSchemas();

    const { fields, slots } = planOf(order);

    expect(nodeAt(fields, ['customer'])).toEqual({
      kind: 'entity',
      target: user
    });
    expect(nodeAt(fields, ['tags'])).toEqual({
      kind: 'entityList',
      target: tag
    });
    expect(nodeAt(fields, ['meta', 'editors'])).toEqual({
      kind: 'entityList',
      target: user
    });
    expect(nodeAt(fields, ['meta', 'reviewer'])).toEqual({
      kind: 'entity',
      target: user
    });
    // The slots are the relations of the same tree, in the same order.
    expect(slots.map(slot => `${slot.path} ${slot.kind}`)).toEqual([
      'customer entity',
      'tags entityList',
      'meta.editors entityList',
      'meta.reviewer entity',
      'items[].product entity',
      'items[].alt entity',
      'grid[] entityList'
    ]);
  });
});
