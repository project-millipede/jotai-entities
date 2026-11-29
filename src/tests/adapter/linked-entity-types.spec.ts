import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import { createSchemaBoundGraphAdapter } from '../../adapter';
import { schema } from '../../normalizer';
import { createSeedGraphAdapter } from '../shared/graph-schema';

/**
 * The type of a linked entity, worked out from the schema an adapter is
 * bound to.
 *
 * The `expectTypeOf` and `@ts-expect-error` lines are enforced by
 * `pnpm typecheck`, not by vitest. Every test also reads the values, so
 * that what the types say is held against what the store gives.
 */

type User = { id: string; name: string; contactList?: ContactList };

type ContactList = { id: string; contacts: User[] };

type Comment = { id: string; body: string; author: User };

type Product = { id: string; label: string };

type Post = {
  id: string;
  title: string;
  tags: string[];
  author: User;
  reviewer?: User;
  comments: Comment[];
  meta: { note: string; owner: User; editors: User[] };
  items: { amount: number; product: Product; spares: Product[] }[];
};

const createAdapter = () => {
  const user = schema<User>().entity('users');
  const comment = schema<Comment>().entity('comments', { author: user });
  const product = schema<Product>().entity('products');
  const post = schema<Post>().entity('posts', {
    author: user,
    reviewer: user,
    comments: [comment],
    meta: { owner: user, editors: [user] },
    items: [{ product, spares: [product] }]
  });

  const store = createStore();
  const { graph, ingest } = createSchemaBoundGraphAdapter({
    store,
    schema: [post]
  });
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };
  ingest([
    {
      id: 'p1',
      title: 'Hello',
      tags: ['a'],
      author: ada,
      comments: [{ id: 'c1', body: 'first', author: bob }],
      meta: { note: 'draft', owner: bob, editors: [ada] },
      items: [
        {
          amount: 2,
          product: { id: 'x1', label: 'Pen' },
          spares: [{ id: 'x2', label: 'Cap' }]
        }
      ]
    }
  ]);

  return { store, graph };
};

describe('the type of a linked entity', () => {
  test('own fields keep their stored type', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    expectTypeOf(post.id).toEqualTypeOf<string>();
    expectTypeOf(post.title).toEqualTypeOf<string>();
    expectTypeOf(post.tags).toEqualTypeOf<string[]>();
    expectTypeOf(post.meta.note).toEqualTypeOf<string>();
    expect([post.title, post.tags, post.meta.note]).toEqual([
      'Hello',
      ['a'],
      'draft'
    ]);

    const calls = () => {
      // @ts-expect-error `subtitle` is not a field of a post.
      return post.subtitle;
    };
    expect(calls()).toBeUndefined();
  });

  test('a single relation is an atom of the linked target', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    const author = store.get(post.author);
    expectTypeOf(author?.name).toEqualTypeOf<string | undefined>();
    expect(author?.name).toBe('Ada');

    // The same type as asking for the user directly.
    expectTypeOf(post.author).toEqualTypeOf(
      graph.selectors.linkedEntityAtom('users', 'u1')
    );

    const calls = () => {
      // @ts-expect-error The author is an atom, not a user.
      return post.author.name;
    };
    expect(calls()).toBeUndefined();
  });

  test('an optional single relation is an atom or not there', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    expectTypeOf(post.reviewer).toEqualTypeOf<typeof post.author | undefined>();
    expect(post.reviewer).toBeUndefined();
  });

  test('a list relation is an atom of a list of atoms', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    const direct = graph.selectors.linkedEntityAtom('comments', 'c1');
    const comments = store.get(post.comments);
    expectTypeOf(comments).toEqualTypeOf<(typeof direct)[] | undefined>();

    const [firstAtom] = comments ?? [];
    if (firstAtom === undefined) {
      throw new Error('no comment');
    }
    const first = store.get(firstAtom);
    expectTypeOf(first?.body).toEqualTypeOf<string | undefined>();
    expect(first?.body).toBe('first');

    // Three levels down, typed all the way: post, comment, its author.
    const commenter = first === undefined ? undefined : store.get(first.author);
    expectTypeOf(commenter?.name).toEqualTypeOf<string | undefined>();
    expect(commenter?.name).toBe('Bob');
  });

  test('relations inside a plain part are typed where they stand', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    expectTypeOf(post.meta.owner).toEqualTypeOf(post.author);
    expect(store.get(post.meta.owner)?.name).toBe('Bob');

    const editors = store.get(post.meta.editors);
    expectTypeOf(editors).toEqualTypeOf<(typeof post.author)[] | undefined>();
    expect(editors).toHaveLength(1);
  });

  test('relations inside a list of plain objects', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));
    if (post === undefined) {
      throw new Error('no post');
    }

    const [item] = post.items;
    if (item === undefined) {
      throw new Error('no item');
    }

    expectTypeOf(item.amount).toEqualTypeOf<number>();
    const product = store.get(item.product);
    expectTypeOf(product?.label).toEqualTypeOf<string | undefined>();
    expect(product?.label).toBe('Pen');

    // Stored with its item: a plain list of atoms, with no atom around it.
    expectTypeOf(item.spares).toEqualTypeOf<(typeof item.product)[]>();
    expect(item.spares).toHaveLength(1);
  });

  test('an entity without relations has its stored type', () => {
    const { store, graph } = createAdapter();

    const product = store.get(graph.selectors.linkedEntityAtom('products', 'x1'));

    expectTypeOf(product).toEqualTypeOf<Product | undefined>();
    expect(product).toEqual({ id: 'x1', label: 'Pen' });
  });

  test('schemas in a circle are typed all the way round', () => {
    const user = schema<User>().entity('users');
    const contactList = schema<ContactList>().entity('contactLists', {
      contacts: [user]
    });
    const userWithContacts = user.define({ contactList });

    const store = createStore();
    const { graph, ingest } = createSchemaBoundGraphAdapter({
      store,
      schema: [userWithContacts]
    });
    const ada: User = { id: 'u1', name: 'Ada' };
    ada.contactList = { id: 'l1', contacts: [ada] };
    ingest([ada]);

    const adaAtom = graph.selectors.linkedEntityAtom('users', 'u1');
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

    // The contact is a user again, with the contact list as an atom: the
    // type is the one of the bucket, whichever way a user is reached.
    expectTypeOf(contactAtom).toEqualTypeOf(adaAtom);
    expect(contactAtom).toBe(adaAtom);

    const contact = store.get(contactAtom);
    expectTypeOf(contact?.name).toEqualTypeOf<string | undefined>();
    expectTypeOf(contact?.contactList).toEqualTypeOf<
      NonNullable<typeof linkedAda>['contactList']
    >();
  });

  test('a schema that points at itself is typed at every depth', () => {
    type Reply = { id: string; body: string; replies?: Reply[] };
    const reply = schema<Reply>()
      .entity('replies')
      .define(self => ({ replies: [self] }));

    const store = createStore();
    const { graph, ingest } = createSchemaBoundGraphAdapter({
      store,
      schema: [reply]
    });
    ingest([
      {
        id: 'r1',
        body: 'top',
        replies: [{ id: 'r2', body: 'below', replies: [{ id: 'r3', body: 'deep' }] }]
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

  test('an adapter that knows its schema only as some schema', () => {
    const graph = createSeedGraphAdapter();

    const post = graph.store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));

    expectTypeOf(post).toEqualTypeOf<Record<string, unknown> | undefined>();
    expectTypeOf(graph.selectors.linkedEntityAtom('posts', 'p1')).toExtend<
      Atom<unknown>
    >();
    expect(post).toBeUndefined();
  });
});
