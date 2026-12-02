import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import { createSchemaBoundGraphAdapter } from '../../adapter';
import { createTypedGraphAdapter } from '../../adapter/core/typed-walk-bound';
import { createRelationResolver } from '../../adapter/common/schema-relations';
import { schema as realSchema } from '../../normalizer';
import type { PlanField, PlanNode } from '../../normalizer/schema-plan';
import { listOf, schema } from '../../normalizer/typed-walk';
import type { Forms, BuilderSchema } from '../../normalizer/typed-walk';
import { isArray, isPlainObject, isRecord } from '../../utils/guards';
import { planSteps } from '../shared/describe-steps';

/**
 * The linked read on the adapter of typed steps.
 *
 * 1. A typed step states every relation it has, with the bucket it leads
 *    to. It is held against the plan of the real schemas.
 * 2. `linkedEntityAtom` gives on typed steps what it gives on the real
 *    schemas: the same data in, the same linked entities out.
 * 3. The type of a linked entity comes from the steps.
 */

type User = { id: string; name: string };

type Comment = { id: string; body: string; author: User };

type Product = { id: string; label: string };

type Meta = { note: string; owner: User; editors: User[] };

type Item = { amount: number; product: Product; spares: Product[] };

type Post = {
  id: string;
  title: string;
  tags: string[];
  author: User;
  reviewer?: User;
  comments: Comment[];
  meta: Meta;
  items: Item[];
};

const realUser = realSchema<User>().entity('users');
const realComment = realSchema<Comment>().entity('comments', {
  author: realUser
});
const realProduct = realSchema<Product>().entity('products');
const realPost = realSchema<Post>().entity('posts', {
  author: realUser,
  reviewer: realUser,
  comments: [realComment],
  meta: { owner: realUser, editors: [realUser] },
  items: [{ product: realProduct, spares: [realProduct] }]
});

const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const product = schema<Product>().entity('products', {});
const post = schema<Post>().entity('posts', {
  author: user,
  reviewer: user,
  comments: listOf(comment),
  meta: schema<Meta>().object({ owner: user, editors: listOf(user) }),
  items: listOf(
    schema<Item>().object({ product, spares: listOf(product) })
  )
});

const createPosts = (): Post[] => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };

  return [
    {
      id: 'p1',
      title: 'Hello',
      tags: ['a', 'b'],
      author: ada,
      comments: [
        { id: 'c1', body: 'first', author: bob },
        { id: 'c2', body: 'second', author: ada }
      ],
      meta: { note: 'draft', owner: bob, editors: [ada, bob] },
      items: [
        {
          amount: 2,
          product: { id: 'x1', label: 'Pen' },
          spares: [{ id: 'x2', label: 'Cap' }]
        }
      ]
    },
    {
      id: 'p2',
      title: 'Second',
      tags: [],
      author: bob,
      comments: [],
      meta: { note: '', owner: bob, editors: [] },
      items: []
    }
  ];
};

const createTyped = () => {
  const store = createStore();
  const { graph, ingest } = createTypedGraphAdapter({
    store,
    root: listOf(post)
  });
  ingest(createPosts());

  return { store, graph };
};

const createReal = () => {
  const store = createStore();
  const { graph, ingest } = createSchemaBoundGraphAdapter({
    store,
    schema: [realPost]
  });
  ingest(createPosts());

  return { store, graph };
};

/**
 * The relations of a bucket written out as text, one line per field, so
 * that the plan of typed steps and the plan of real schemas can be held
 * against each other. A target is written by its bucket name.
 */
const outline = (fields: readonly PlanField[], indent = ''): string =>
  fields
    .map(({ field, node }) => `${indent}${field} ${outlineNode(node, indent)}`)
    .join('\n');

const outlineNode = (node: PlanNode, indent: string): string => {
  switch (node.kind) {
    case 'entity':
      return `entity -> ${node.target.key}`;
    case 'entityList':
      return `entityList -> ${node.target.key}`;
    case 'plainList':
      return node.element === undefined
        ? 'plainList'
        : `plainList ${outlineNode(node.element, indent)}`;
    case 'plainObject':
      return `plainObject\n${outline(node.fields, `${indent}  `)}`;
  }
};

const isAtom = (candidate: unknown): candidate is Atom<unknown> =>
  isRecord(candidate) && typeof candidate['read'] === 'function';

/**
 * A linked value as plain data: every atom in it is read, and what it
 * holds is read in turn. An atom that is met again on its own way down is
 * written as '(again)', so that data in a circle ends.
 */
const unfold = (
  read: (source: Atom<unknown>) => unknown,
  value: unknown,
  open: readonly Atom<unknown>[] = []
): unknown => {
  if (isAtom(value)) {
    return open.includes(value)
      ? '(again)'
      : unfold(read, read(value), [...open, value]);
  }
  if (isArray(value)) {
    return value.map(item => unfold(read, item, open));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([field, item]) => [
        field,
        unfold(read, item, open)
      ])
    );
  }

  return value;
};

describe('typed walk: a step states all its relations', () => {
  test('the plan of typed steps is the plan of the real schemas', () => {
    const planned = planSteps([listOf(post)]);
    const resolver = createRelationResolver([[realPost]]);

    expect([...planned.keys()].sort()).toEqual([
      'comments',
      'posts',
      'products',
      'users'
    ]);
    for (const bucket of planned.keys()) {
      const typedPlan = planned.get(bucket);
      const realPlan = resolver(bucket);

      expect(typedPlan?.listPaths).toEqual(realPlan?.listPaths);
      expect(outline(typedPlan?.fields ?? [])).toBe(
        outline(realPlan?.fields ?? [])
      );
    }
  });

  test('every relation is there, with its kind and its target', () => {
    const planned = planSteps([listOf(post)]);

    expect(outline(planned.get('posts')?.fields ?? [])).toBe(
      [
        'author entity -> users',
        'reviewer entity -> users',
        'comments entityList -> comments',
        'meta plainObject',
        '  owner entity -> users',
        '  editors entityList -> users',
        'items plainList plainObject',
        '  product entity -> products',
        '  spares entityList -> products'
      ].join('\n')
    );
    expect(outline(planned.get('comments')?.fields ?? [])).toBe(
      'author entity -> users'
    );
    expect(planned.get('users')).toEqual({ listPaths: [], fields: [] });
    expect(planned.get('drafts')).toBeUndefined();
  });

  test('a list of lists is gone through element by element', () => {
    type Board = { id: string; grid: Product[][] };
    const board = schema<Board>().entity('boards', {
      grid: listOf(listOf(product))
    });
    const realBoard = realSchema<Board>().entity('boards', {
      grid: [[realProduct]]
    });

    const planned = planSteps([board]).get('boards');
    const realPlan = createRelationResolver([realBoard])('boards');

    const outlined = outline(planned?.fields ?? []);
    expect(outlined).toBe('grid plainList entityList -> products');
    expect(outlined).toBe(outline(realPlan?.fields ?? []));
    expect(planned?.listPaths).toEqual([]);
  });

  test('an entity that leads back to itself states that relation too', () => {
    type Reply = { id: string; body: string; replies?: Reply[] };
    const reply = schema<Reply>().entityWithSelf('replies', {}, self => ({
      replies: listOf(self)
    }));

    const planned = planSteps([reply]).get('replies');

    expect(outline(planned?.fields ?? [])).toBe('replies entityList -> replies');
    expect(planned?.listPaths).toEqual(['replies']);
  });
});

describe('typed walk: the linked read on the adapter of typed steps', () => {
  test('the same data gives the same linked entities', () => {
    const typed = createTyped();
    const real = createReal();

    for (const id of ['p1', 'p2']) {
      const typedPost = unfold(
        source => typed.store.get(source),
        typed.graph.selectors.linkedEntityAtom('posts', id)
      );
      const realPost = unfold(
        source => real.store.get(source),
        real.graph.selectors.linkedEntityAtom('posts', id)
      );

      expect(typedPost).toEqual(realPost);
    }

    expect(
      unfold(
        source => typed.store.get(source),
        typed.graph.selectors.linkedEntityAtom('posts', 'p1')
      )
    ).toEqual({
      id: 'p1',
      title: 'Hello',
      tags: ['a', 'b'],
      author: { id: 'u1', name: 'Ada' },
      comments: [
        { id: 'c1', body: 'first', author: { id: 'u2', name: 'Bob' } },
        { id: 'c2', body: 'second', author: { id: 'u1', name: 'Ada' } }
      ],
      meta: {
        note: 'draft',
        owner: { id: 'u2', name: 'Bob' },
        editors: [
          { id: 'u1', name: 'Ada' },
          { id: 'u2', name: 'Bob' }
        ]
      },
      items: [
        {
          amount: 2,
          product: { id: 'x1', label: 'Pen' },
          spares: [{ id: 'x2', label: 'Cap' }]
        }
      ]
    });
  });

  test('a single relation is the atom of the related entity', () => {
    const { store, graph } = createTyped();

    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (linked === undefined) {
      throw new Error('no post');
    }

    const adaAtom = graph.selectors.linkedEntityAtom('users', 'u1');
    expectTypeOf(linked.author).toEqualTypeOf(adaAtom);
    expect(linked.author).toBe(adaAtom);

    const author = store.get(linked.author);
    expectTypeOf(author?.name).toEqualTypeOf<string | undefined>();
    expect(author?.name).toBe('Ada');

    expectTypeOf(linked.title).toEqualTypeOf<string>();
    expectTypeOf(linked.tags).toEqualTypeOf<string[]>();
    expectTypeOf(linked.meta.note).toEqualTypeOf<string>();

    const calls = () => {
      // @ts-expect-error The author is an atom, not a user.
      const name = linked.author.name;
      // @ts-expect-error `subtitle` is not a field of a post.
      const subtitle = linked.subtitle;

      return [name, subtitle];
    };
    expect(calls()).toEqual([undefined, undefined]);
  });

  test('an optional single relation is an atom or not there', () => {
    const { store, graph } = createTyped();

    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (linked === undefined) {
      throw new Error('no post');
    }

    expectTypeOf(linked.reviewer).toEqualTypeOf<
      typeof linked.author | undefined
    >();
    expect(linked.reviewer).toBeUndefined();
  });

  test('a list relation is one atom of a list of atoms', () => {
    const { store, graph } = createTyped();

    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (linked === undefined) {
      throw new Error('no post');
    }

    const direct = graph.selectors.linkedEntityAtom('comments', 'c1');
    const comments = store.get(linked.comments);
    expectTypeOf(comments).toEqualTypeOf<(typeof direct)[] | undefined>();
    expect(comments).toHaveLength(2);

    const [firstAtom] = comments ?? [];
    if (firstAtom === undefined) {
      throw new Error('no comment');
    }
    expect(firstAtom).toBe(direct);

    // Three levels down, typed all the way: post, comment, its author.
    const first = store.get(firstAtom);
    const commenter = first === undefined ? undefined : store.get(first.author);
    expectTypeOf(commenter?.name).toEqualTypeOf<string | undefined>();
    expect(commenter?.name).toBe('Bob');
  });

  test('relations inside a plain part are typed where they stand', () => {
    const { store, graph } = createTyped();

    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (linked === undefined) {
      throw new Error('no post');
    }

    expectTypeOf(linked.meta.owner).toEqualTypeOf(linked.author);
    expect(store.get(linked.meta.owner)?.name).toBe('Bob');

    const editors = store.get(linked.meta.editors);
    expectTypeOf(editors).toEqualTypeOf<
      (typeof linked.author)[] | undefined
    >();
    expect(editors).toHaveLength(2);
  });

  test('relations inside a list of plain objects', () => {
    const { store, graph } = createTyped();

    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (linked === undefined) {
      throw new Error('no post');
    }

    const [item] = linked.items;
    if (item === undefined) {
      throw new Error('no item');
    }

    expectTypeOf(item.amount).toEqualTypeOf<number>();
    const pen = store.get(item.product);
    expectTypeOf(pen?.label).toEqualTypeOf<string | undefined>();
    expect(pen?.label).toBe('Pen');

    // Stored with its item: a plain list of atoms, with no atom around it.
    expectTypeOf(item.spares).toEqualTypeOf<(typeof item.product)[]>();
    expect(item.spares).toHaveLength(1);
  });

  test('an entity without relations has its stored fields', () => {
    const { store, graph } = createTyped();

    const pen = store.get(graph.selectors.linkedEntityAtom('products', 'x1'));

    // Nothing is exchanged: it can stand where a product is asked for.
    const plain: Product | undefined = pen;
    expectTypeOf(pen?.id).toEqualTypeOf<string | undefined>();
    expectTypeOf(pen?.label).toEqualTypeOf<string | undefined>();
    expect(plain).toEqual({ id: 'x1', label: 'Pen' });
  });

  test('renaming a user tells the reader of the user, not of the post', () => {
    const { store, graph } = createTyped();

    const told = { post: 0, user: 0 };
    const stops = [
      store.sub(graph.selectors.linkedEntityAtom('posts', 'p1'), () => {
        told.post += 1;
      }),
      store.sub(graph.selectors.linkedEntityAtom('users', 'u1'), () => {
        told.user += 1;
      })
    ];

    graph.crud.update({
      bucketKey: 'users',
      id: 'u1',
      partial: { name: 'Ada L.' }
    });

    expect(told).toEqual({ post: 0, user: 1 });
    for (const stop of stops) {
      stop();
    }
  });
});

describe('typed walk: the links a step states', () => {
  test('a step cannot be seen as having more links than it has', () => {
    const seenWithLinks =
      <P extends Forms, Needs, Buckets, Paths, Links>(
        step: BuilderSchema<P, Needs, Buckets, Paths, Links>
      ) =>
      <More>(): BuilderSchema<P, Needs, Buckets, Paths, Links & More> =>
        // @ts-expect-error The step does not have the links `More`.
        step;
    expect(seenWithLinks).toBeTypeOf('function');
  });
});

describe('typed walk: the linked read on entities in a circle', () => {
  test('an entity that leads back to itself is typed at every depth', () => {
    type Reply = { id: string; body: string; replies?: Reply[] };
    const reply = schema<Reply>().entityWithSelf('replies', {}, self => ({
      replies: listOf(self)
    }));

    const store = createStore();
    const { graph, ingest } = createTypedGraphAdapter({
      store,
      root: listOf(reply)
    });
    ingest([
      {
        id: 'r1',
        body: 'top',
        replies: [
          { id: 'r2', body: 'below', replies: [{ id: 'r3', body: 'deep' }] }
        ]
      }
    ]);

    const topAtom = graph.selectors.linkedEntityAtom('replies', 'r1');
    const top = store.get(topAtom);
    const [belowAtom] =
      top?.replies === undefined ? [] : (store.get(top.replies) ?? []);
    if (belowAtom === undefined) {
      throw new Error('no reply');
    }
    const below = store.get(belowAtom);
    const [deepAtom] =
      below?.replies === undefined ? [] : (store.get(below.replies) ?? []);
    if (deepAtom === undefined) {
      throw new Error('no reply below');
    }

    expectTypeOf(belowAtom).toEqualTypeOf(topAtom);
    expectTypeOf(deepAtom).toEqualTypeOf(topAtom);
    expectTypeOf(store.get(deepAtom)?.body).toEqualTypeOf<string | undefined>();
    expect(store.get(deepAtom)?.body).toBe('deep');
  });

  test('two entities that point at each other, all the way round', () => {
    type Member = { id: string; name: string; contactList?: ContactList };
    type ContactList = { id: string; contacts: Member[] };

    const member = schema<Member>().entityWithSelf('members', {}, self => ({
      contactList: schema<ContactList>().entity('contactLists', {
        contacts: listOf(self)
      })
    }));

    const store = createStore();
    const { graph, ingest } = createTypedGraphAdapter({
      store,
      root: listOf(member)
    });
    const ada: Member = { id: 'm1', name: 'Ada' };
    ada.contactList = { id: 'l1', contacts: [ada] };
    ingest([ada]);

    const adaAtom = graph.selectors.linkedEntityAtom('members', 'm1');
    const linkedAda = store.get(adaAtom);
    const list =
      linkedAda?.contactList === undefined
        ? undefined
        : store.get(linkedAda.contactList);
    const [contactAtom] =
      list === undefined ? [] : (store.get(list.contacts) ?? []);
    if (contactAtom === undefined) {
      throw new Error('no contact');
    }

    // The contact is a member again: the same atom, and the same type.
    expectTypeOf(contactAtom).toEqualTypeOf(adaAtom);
    expect(contactAtom).toBe(adaAtom);

    const contact = store.get(contactAtom);
    expectTypeOf(contact?.name).toEqualTypeOf<string | undefined>();
    expect(contact?.name).toBe('Ada');
  });
});
