import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema } from '../../normalizer';
import { Denormalizer } from '../../normalizer/denormalize';
import { Normalizer } from '../../normalizer/normalize';
import { prepareRoot } from '../../normalizer/schema-plan';
import { isArray, isRecord } from '../../utils/guards';

/**
 * A relation can sit in five kinds of places inside an entity. These tests
 * go through all five, in both directions.
 *
 *   customer: user                     one entity
 *   tags: [tag]                        a list of entities
 *   meta: { editors: [user], … }       inside a plain object
 *   items: [{ product, alt: product }] inside a list of plain objects
 *   grid: [[tag]]                      a list of lists
 *
 * `notes: []` is a list declared without an element: nothing in it is a
 * relation.
 *
 * 1. The first group takes well-formed data apart and puts it together.
 * 2. The second and third group pin what each walk does with data that is
 *    not well-formed: ids where entities are expected, objects without an
 *    id, `null`, entities that are not stored, values of another shape.
 */

type User = { id: string; name: string };
type Tag = { id: string };
type Product = { id: string; name: string };
type Order = {
  id: string;
  note?: string;
  customer?: User;
  tags?: Tag[];
  meta?: { text?: string; editors?: User[]; reviewer?: User };
  items?: { quantity?: number; product?: Product; alt?: Product }[];
  grid?: Tag[][];
  notes?: Tag[];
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
    grid: [[tag]],
    notes: []
  });

  return { user, tag, product, order };
};

const createOrder = (): Order => ({
  id: 'o1',
  note: 'First order',
  customer: { id: 'u1', name: 'Ada' },
  tags: [{ id: 't1' }, { id: 't2' }],
  meta: {
    text: 'checked',
    editors: [{ id: 'u2', name: 'Bob' }],
    reviewer: { id: 'u3', name: 'Cy' }
  },
  items: [
    { quantity: 2, product: { id: 'p1', name: 'Pen' } },
    {
      quantity: 1,
      product: { id: 'p2', name: 'Ink' },
      alt: { id: 'p3', name: 'Dye' }
    }
  ],
  grid: [[{ id: 't1' }], [{ id: 't3' }, { id: 't4' }]]
});

describe('a relation in every kind of place', () => {
  test('normalize replaces each of them by ids and stores the entities', () => {
    const { order } = createSchemas();

    const { result, entities } = normalize(createOrder(), order);

    expect(result).toBe('o1');
    expect(entities.orders).toEqual({
      o1: {
        id: 'o1',
        note: 'First order',
        customer: 'u1',
        tags: ['t1', 't2'],
        meta: { text: 'checked', editors: ['u2'], reviewer: 'u3' },
        items: [
          { quantity: 2, product: 'p1' },
          { quantity: 1, product: 'p2', alt: 'p3' }
        ],
        grid: [['t1'], ['t3', 't4']]
      }
    });
    expect(Object.keys(entities.users)).toEqual(['u1', 'u2', 'u3']);
    expect(Object.keys(entities.tags)).toEqual(['t1', 't2', 't3', 't4']);
    expect(Object.keys(entities.products)).toEqual(['p1', 'p2', 'p3']);
  });

  test('denormalize puts them back', () => {
    const { order } = createSchemas();
    const { result, entities } = normalize(createOrder(), order);

    // Strict: a field the input does not have is not added as `undefined`.
    expect(denormalize(result, order, entities)).toStrictEqual(createOrder());
  });

  test('a root that is a list, a plain object or a list of lists', () => {
    const { user, tag, order } = createSchemas();
    const ada: User = { id: 'u1', name: 'Ada' };

    const asList = normalize([createOrder()], [order]);
    expect(asList.result).toEqual(['o1']);
    expect(denormalize(asList.result, [order], asList.entities)).toEqual([
      createOrder()
    ]);

    const asObject = normalize(
      { orders: [createOrder()], me: ada },
      { orders: [order], me: user }
    );
    expect(asObject.result).toEqual({ orders: ['o1'], me: 'u1' });

    const asGrid = normalize([[{ id: 't1' }], [{ id: 't2' }]], [[tag]]);
    expect(asGrid.result).toEqual([['t1'], ['t2']]);
    expect(Object.keys(asGrid.entities.tags)).toEqual(['t1', 't2']);
  });
});

describe('normalize: what it does at each place', () => {
  test('two relations behind one list of plain objects are visited item by item', () => {
    const { order } = createSchemas();
    const normalizer = new Normalizer();

    // The same product three times, each copy with another name. Item by
    // item the order is a, b, c; the last copy wins.
    normalizer.follow(
      {
        id: 'o1',
        items: [
          { product: { id: 'p1', name: 'a' }, alt: { id: 'p1', name: 'b' } },
          { product: { id: 'p1', name: 'c' } }
        ]
      },
      prepareRoot(order)
    );

    expect(normalizer.entities['products']).toEqual({
      p1: { id: 'p1', name: 'c' }
    });
  });

  test('a relation that already holds an id is left as it is, at every place', () => {
    const { order } = createSchemas();
    const normalizer = new Normalizer();

    normalizer.follow(
      {
        id: 'o1',
        customer: 'u1',
        tags: ['t1', { id: 't2' }],
        meta: { editors: ['u2'], reviewer: 'u3' },
        items: [{ product: 'p1' }],
        grid: [['t3']]
      },
      prepareRoot(order)
    );

    expect(normalizer.entities).toEqual({
      tags: { t2: { id: 't2' } },
      orders: {
        o1: {
          id: 'o1',
          customer: 'u1',
          tags: ['t1', 't2'],
          meta: { editors: ['u2'], reviewer: 'u3' },
          items: [{ product: 'p1' }],
          grid: [['t3']]
        }
      }
    });
  });

  test('a keyed collection in place of a list gives a list', () => {
    const { order } = createSchemas();
    const normalizer = new Normalizer();

    normalizer.follow(
      {
        id: 'o1',
        tags: { first: { id: 't1' }, second: { id: 't2' } },
        items: { only: { product: { id: 'p1', name: 'Pen' } } },
        notes: { first: { id: 'n1' } }
      },
      prepareRoot(order)
    );

    expect(normalizer.entities['orders']).toEqual({
      o1: {
        id: 'o1',
        tags: ['t1', 't2'],
        items: [{ product: 'p1' }],
        // No element is declared: the values are not taken apart.
        notes: [{ id: 'n1' }]
      }
    });
  });

  const withoutId: { place: string; input: object; message: string }[] = [
    {
      place: 'one entity',
      input: { id: 'o1', customer: { name: 'No id' } },
      message: 'Entity "users": the id must be a string, got undefined.'
    },
    {
      place: 'a list of entities',
      input: { id: 'o1', tags: [{ id: 't1' }, { label: 'No id' }] },
      message: 'Entity "tags": the id must be a string, got undefined.'
    },
    {
      place: 'inside a plain object',
      input: { id: 'o1', meta: { text: 'kept', reviewer: { name: 'No id' } } },
      message: 'Entity "users": the id must be a string, got undefined.'
    },
    {
      place: 'inside a list of plain objects',
      input: { id: 'o1', items: [{ quantity: 1, product: { name: 'No id' } }] },
      message: 'Entity "products": the id must be a string, got undefined.'
    },
    {
      place: 'a list of lists',
      input: { id: 'o1', grid: [[{ id: 't1' }], [{ label: 'No id' }]] },
      message: 'Entity "tags": the id must be a string, got undefined.'
    },
    {
      place: 'the input itself',
      input: { note: 'No id' },
      message: 'Entity "orders": the id must be a string, got undefined.'
    }
  ];

  test.for(withoutId)(
    'an object without an id is refused: $place',
    ({ input, message }) => {
      const { order } = createSchemas();
      const normalizer = new Normalizer();

      // Where the schema says an entity belongs, an object is an entity,
      // and an entity has an id. The bucket of that entity is named.
      expect(() => normalizer.follow(input, prepareRoot(order))).toThrow(
        new TypeError(message)
      );
    }
  );

  test('null, and a value of another shape than declared, are left as they are', () => {
    const { order } = createSchemas();
    const normalizer = new Normalizer();

    normalizer.follow(
      {
        id: 'o1',
        customer: null,
        tags: 'not a list',
        meta: 7,
        items: [null, 'text', { product: null }],
        grid: [null, 'text']
      },
      prepareRoot(order)
    );

    expect(normalizer.entities).toEqual({
      orders: {
        o1: {
          id: 'o1',
          customer: null,
          tags: 'not a list',
          meta: 7,
          items: [null, 'text', { product: null }],
          grid: [null, 'text']
        }
      }
    });
  });

  test('the input is not written to, at any level', () => {
    const { order } = createSchemas();
    const input = createOrder();

    normalize(input, order);

    expect(input).toEqual(createOrder());
  });
});

describe('denormalize: what it does at each place', () => {
  const createStored = () => ({
    orders: {
      o1: {
        id: 'o1',
        customer: 'u1',
        tags: ['t1', 'gone'],
        meta: { text: 'checked', editors: ['u1', 'gone'], reviewer: 'gone' },
        items: [{ quantity: 2, product: 'p1' }, { product: 'gone' }],
        grid: [['t1', 'gone']],
        notes: ['t1']
      }
    },
    users: { u1: { id: 'u1', name: 'Ada' } },
    tags: { t1: { id: 't1' } },
    products: { p1: { id: 'p1', name: 'Pen' } }
  });

  test('an id that is not stored gives undefined, at every place', () => {
    const { order } = createSchemas();

    const result = new Denormalizer(createStored()).follow('o1', prepareRoot(order));

    expect(result).toEqual({
      id: 'o1',
      customer: { id: 'u1', name: 'Ada' },
      tags: [{ id: 't1' }, undefined],
      meta: {
        text: 'checked',
        editors: [{ id: 'u1', name: 'Ada' }, undefined],
        reviewer: undefined
      },
      items: [
        { quantity: 2, product: { id: 'p1', name: 'Pen' } },
        { product: undefined }
      ],
      grid: [[{ id: 't1' }, undefined]],
      // No element is declared: the ids are not replaced.
      notes: ['t1']
    });
  });

  test('null, and a value of another shape than declared, are left as they are', () => {
    const { order } = createSchemas();
    const stored = {
      orders: {
        o1: {
          id: 'o1',
          customer: null,
          tags: null,
          meta: { editors: null, reviewer: 7 },
          items: [null, 'text', { product: null }],
          grid: 'not a list'
        },
        o2: {
          id: 'o2',
          tags: { keyed: 't1' },
          meta: 'text',
          items: 7,
          grid: [null, [7, null, { id: 't1' }]]
        },
        o3: { id: 'o3', tags: [7, null, { id: 't1' }], meta: {} }
      }
    };

    const denormalizer = new Denormalizer(stored);

    expect(denormalizer.follow('o1', prepareRoot(order))).toStrictEqual(stored.orders.o1);
    expect(denormalizer.follow('o2', prepareRoot(order))).toStrictEqual(stored.orders.o2);
    expect(denormalizer.follow('o3', prepareRoot(order))).toStrictEqual(stored.orders.o3);
  });

  test('the stored data is not written to, at any level', () => {
    const { order } = createSchemas();
    const stored = createStored();

    const result = new Denormalizer(stored).follow('o1', prepareRoot(order));

    expect(stored).toEqual(createStored());
    // The plain objects on the way to a relation are copies as well.
    const storedOrder = stored.orders.o1;
    if (!isRecord(result)) {
      throw new Error('Expected the order to come back as an object.');
    }
    expect(result).not.toBe(storedOrder);
    const { meta, items } = result;
    expect(meta).not.toBe(storedOrder.meta);
    expect(items).not.toBe(storedOrder.items);
    const [firstItem] = isArray(items) ? items : [];
    const [firstStoredItem] = storedOrder.items;
    expect(firstItem).toEqual({
      quantity: 2,
      product: { id: 'p1', name: 'Pen' }
    });
    expect(firstItem).not.toBe(firstStoredItem);
  });
});
