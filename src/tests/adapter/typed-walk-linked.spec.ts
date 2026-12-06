import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createTypedGraphAdapter } from '../../adapter/core/typed-walk-bound';
import { listOf, schema } from '../../normalizer/typed-walk';

/**
 * The linked read on the adapter of typed steps.
 *
 * The type of a linked entity comes from the steps.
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
    schema: listOf(post)
  });
  ingest(createPosts());

  return { store, graph };
};

describe('typed walk: the linked read on the adapter of typed steps', () => {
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
});

describe('typed walk: the linked read on entities in a circle', () => {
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
      schema: listOf(member)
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
