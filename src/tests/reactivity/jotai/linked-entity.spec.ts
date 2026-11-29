import { describe, expect, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import { createSchemaBoundGraphAdapter } from '../../../adapter';
import { schema } from '../../../normalizer';
import { isRecord } from '../../../utils/guards';

/**
 * The linked entity: an entity as it is stored, with every relation
 * exchanged for an atom.
 *
 * 1. A single relation is the atom of the related entity.
 * 2. A list relation is one atom; its value is the list of the atoms of
 *    its entities.
 * 3. Everything else is the stored value.
 *
 * So a reader of an entity is told when that entity changes, and is left
 * alone when an entity it points at changes. Whoever shows the related
 * entity reads its atom, and is told then.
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
  ingest(createPosts());

  return { store, graph };
};

/** The value as an atom; fails the test when it is not one. */
const asAtom = (value: unknown): Atom<unknown> => {
  const isAtom = (candidate: unknown): candidate is Atom<unknown> =>
    isRecord(candidate) && typeof candidate['read'] === 'function';

  if (!isAtom(value)) {
    throw new Error('Expected an atom.');
  }

  return value;
};

/** One field of a record; fails the test when the value is no record. */
const fieldOf = (value: unknown, field: string): unknown => {
  if (!isRecord(value)) {
    throw new Error(`Expected a record with the field "${field}".`);
  }

  return value[field];
};

/** The elements of a list; fails the test when the value is no list. */
const elementsOf = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) {
    throw new Error('Expected a list.');
  }

  return value;
};

describe('the linked entity: what a reader gets', () => {
  test('own fields come as they are stored', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));

    expect(fieldOf(post, 'id')).toBe('p1');
    expect(fieldOf(post, 'title')).toBe('Hello');
    expect(fieldOf(post, 'tags')).toEqual(['a', 'b']);
    expect(fieldOf(fieldOf(post, 'meta'), 'note')).toBe('draft');
    expect(fieldOf(elementsOf(fieldOf(post, 'items'))[0], 'amount')).toBe(2);
  });

  test('a single relation is the atom of the related entity', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const authorAtom = asAtom(fieldOf(post, 'author'));

    expect(authorAtom).toBe(linkedEntityAtom('users', 'u1'));
    expect(store.get(authorAtom)).toEqual({ id: 'u1', name: 'Ada' });
  });

  test('a single relation that is not set is not there', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));

    expect(isRecord(post) && 'reviewer' in post).toBe(false);
  });

  test('a list relation is one atom that holds the atoms of its entities', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const comments = elementsOf(store.get(asAtom(fieldOf(post, 'comments'))));

    expect(comments).toHaveLength(2);
    expect(comments[0]).toBe(linkedEntityAtom('comments', 'c1'));
    expect(comments[1]).toBe(linkedEntityAtom('comments', 'c2'));

    // Three levels down, one read per level: post, comment, its author.
    const first = store.get(asAtom(comments[0]));
    expect(fieldOf(first, 'body')).toBe('first');
    expect(store.get(asAtom(fieldOf(first, 'author')))).toEqual({
      id: 'u2',
      name: 'Bob'
    });
  });

  test('an empty list relation is an atom that holds an empty list', () => {
    const { store, graph } = createAdapter();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p2'));

    expect(store.get(asAtom(fieldOf(post, 'comments')))).toEqual([]);
  });

  test('relations inside a plain part are exchanged where they stand', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const meta = fieldOf(post, 'meta');

    expect(fieldOf(meta, 'note')).toBe('draft');
    expect(asAtom(fieldOf(meta, 'owner'))).toBe(linkedEntityAtom('users', 'u2'));
    expect(store.get(asAtom(fieldOf(meta, 'editors')))).toEqual([
      linkedEntityAtom('users', 'u1'),
      linkedEntityAtom('users', 'u2')
    ]);
  });

  test('a relation inside a list of plain objects is exchanged in each', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const items = elementsOf(fieldOf(post, 'items'));

    expect(fieldOf(items[0], 'amount')).toBe(2);
    expect(asAtom(fieldOf(items[0], 'product'))).toBe(
      linkedEntityAtom('products', 'x1')
    );
    expect(store.get(asAtom(fieldOf(items[0], 'product')))).toEqual({
      id: 'x1',
      label: 'Pen'
    });
  });

  test('it has the fields the stored entity has, and no others', () => {
    const { store, graph } = createAdapter();

    const stored = store.get(graph.selectors.entityAtom('posts', 'p1'));
    const linked = store.get(graph.selectors.linkedEntityAtom('posts', 'p1'));

    expect(Object.keys(linked ?? {}).sort()).toEqual(
      Object.keys(stored ?? {}).sort()
    );
  });
});

describe('the linked entity: a list that is stored with its object', () => {
  test('a list relation inside a list of plain objects is a list of atoms', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    // The spares of an item are stored inside the item, not as a list of
    // their own. So there is no atom for the list: each id is exchanged.
    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const items = elementsOf(fieldOf(post, 'items'));

    expect(fieldOf(items[0], 'spares')).toEqual([
      linkedEntityAtom('products', 'x2')
    ]);
  });
});

describe('the linked entity: the same slice, the same atom', () => {
  test('asking twice gives the same atom', () => {
    const { graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    expect(linkedEntityAtom('posts', 'p1')).toBe(linkedEntityAtom('posts', 'p1'));
    expect(linkedEntityAtom('posts', 'p1')).not.toBe(
      linkedEntityAtom('posts', 'p2')
    );
  });

  test('an entity reached twice is one atom', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    // Ada is the author of the post and of its second comment.
    const post = store.get(linkedEntityAtom('posts', 'p1'));
    const second = store.get(linkedEntityAtom('comments', 'c2'));

    expect(fieldOf(post, 'author')).toBe(fieldOf(second, 'author'));
  });

  test('the atom of a list stays the same while the entity does', () => {
    const { store, graph } = createAdapter();
    const postAtom = graph.selectors.linkedEntityAtom('posts', 'p1');

    const before = fieldOf(store.get(postAtom), 'comments');
    graph.crud.update({
      bucketKey: 'comments',
      id: 'c1',
      partial: { body: 'edited' }
    });

    expect(fieldOf(store.get(postAtom), 'comments')).toBe(before);
  });
});

describe('the linked entity: lists that come and go', () => {
  /** A post that was written without any list. */
  const createBarePost = () => {
    const { store, graph } = createAdapter();
    graph.crud.upsert({
      bucketKey: 'posts',
      id: 'p9',
      partial: { id: 'p9', title: 'Bare', author: 'u1' }
    });

    return { store, graph };
  };

  test('the atom of a list stays the same when the entity itself changes', () => {
    const { store, graph } = createAdapter();
    const postAtom = graph.selectors.linkedEntityAtom('posts', 'p1');

    const before = fieldOf(store.get(postAtom), 'comments');
    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Hello!' }
    });

    expect(fieldOf(store.get(postAtom), 'title')).toBe('Hello!');
    expect(fieldOf(store.get(postAtom), 'comments')).toBe(before);
  });

  test('an entity without a list has no field for it', () => {
    const { store, graph } = createBarePost();

    const post = store.get(graph.selectors.linkedEntityAtom('posts', 'p9'));

    expect(Object.keys(post ?? {}).sort()).toEqual(['author', 'id', 'title']);
  });

  test('a first list: the reader of the entity is told once, and the atom is there', () => {
    const { store, graph } = createBarePost();
    const { linkedEntityAtom } = graph.selectors;
    const postAtom = linkedEntityAtom('posts', 'p9');

    let told = 0;
    const stop = store.sub(postAtom, () => {
      told += 1;
    });
    graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p9',
      relationPath: 'comments',
      ids: ['c1']
    });

    expect(told).toBe(1);
    expect(store.get(asAtom(fieldOf(store.get(postAtom), 'comments')))).toEqual(
      [linkedEntityAtom('comments', 'c1')]
    );
    stop();
  });

  test('a list inside a plain part the entity has no fields for', () => {
    const { store, graph } = createBarePost();
    const { linkedEntityAtom } = graph.selectors;

    // The list is written by itself. The stored entity then has the part
    // for the list alone: { meta: { editors: ['u2'] } }.
    graph.relationOps.replaceIds({
      bucketKey: 'posts',
      id: 'p9',
      relationPath: 'meta.editors',
      ids: ['u2']
    });
    const stored = store.get(graph.selectors.entityAtom('posts', 'p9'));
    const linked = store.get(linkedEntityAtom('posts', 'p9'));

    expect(fieldOf(stored, 'meta')).toEqual({ editors: ['u2'] });
    expect(Object.keys(linked ?? {}).sort()).toEqual(
      Object.keys(stored ?? {}).sort()
    );
    expect(
      store.get(asAtom(fieldOf(fieldOf(linked, 'meta'), 'editors')))
    ).toEqual([linkedEntityAtom('users', 'u2')]);
  });
});

describe('the linked entity: what is not stored', () => {
  test('an entity that is not stored gives undefined', () => {
    const { store, graph } = createAdapter();

    expect(
      store.get(graph.selectors.linkedEntityAtom('posts', 'missing'))
    ).toBeUndefined();
  });

  test('a related entity that is not stored: its atom holds undefined until it arrives', () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;

    graph.crud.upsert({
      bucketKey: 'comments',
      id: 'c9',
      partial: { id: 'c9', body: 'ninth', author: 'u9' }
    });
    const comment = store.get(linkedEntityAtom('comments', 'c9'));
    const authorAtom = asAtom(fieldOf(comment, 'author'));
    expect(store.get(authorAtom)).toBeUndefined();

    let told = 0;
    const stop = store.sub(authorAtom, () => {
      told += 1;
    });
    graph.crud.upsert({
      bucketKey: 'users',
      id: 'u9',
      partial: { id: 'u9', name: 'Cy' }
    });

    expect(told).toBe(1);
    expect(store.get(authorAtom)).toEqual({ id: 'u9', name: 'Cy' });
    stop();
  });

  test('a removed entity: its atom holds undefined, and its reader is told', () => {
    const { store, graph } = createAdapter();
    const commentAtom = graph.selectors.linkedEntityAtom('comments', 'c1');
    expect(fieldOf(store.get(commentAtom), 'body')).toBe('first');

    let told = 0;
    const stop = store.sub(commentAtom, () => {
      told += 1;
    });
    graph.crud.remove({ bucketKey: 'comments', id: 'c1' });

    expect(told).toBe(1);
    expect(store.get(commentAtom)).toBeUndefined();
    stop();
  });
});

describe('the linked entity: who is told', () => {
  type Told = { post: number; comments: number; author: number; list: number };

  /** Readers of the post, its two comments, its author and its comment list. */
  const watch = () => {
    const { store, graph } = createAdapter();
    const { linkedEntityAtom } = graph.selectors;
    const postAtom = linkedEntityAtom('posts', 'p1');
    const listAtom = asAtom(fieldOf(store.get(postAtom), 'comments'));

    const told: Told = { post: 0, comments: 0, author: 0, list: 0 };
    const stops = [
      store.sub(postAtom, () => {
        told.post += 1;
      }),
      store.sub(linkedEntityAtom('comments', 'c1'), () => {
        told.comments += 1;
      }),
      store.sub(linkedEntityAtom('comments', 'c2'), () => {
        told.comments += 1;
      }),
      store.sub(linkedEntityAtom('users', 'u1'), () => {
        told.author += 1;
      }),
      store.sub(listAtom, () => {
        told.list += 1;
      })
    ];
    const postBefore = store.get(postAtom);

    return {
      graph,
      told,
      postIsKept: () => store.get(postAtom) === postBefore,
      stop: () => stops.forEach(stopOne => stopOne())
    };
  };

  test('a comment changes: only its reader', () => {
    const { graph, told, postIsKept, stop } = watch();

    graph.crud.update({
      bucketKey: 'comments',
      id: 'c1',
      partial: { body: 'edited' }
    });

    expect(told).toEqual({ post: 0, comments: 1, author: 0, list: 0 });
    expect(postIsKept()).toBe(true);
    stop();
  });

  test('the author changes her name: only her reader', () => {
    const { graph, told, postIsKept, stop } = watch();

    graph.crud.update({
      bucketKey: 'users',
      id: 'u1',
      partial: { name: 'Ada L.' }
    });

    expect(told).toEqual({ post: 0, comments: 0, author: 1, list: 0 });
    expect(postIsKept()).toBe(true);
    stop();
  });

  test('a comment is appended: only the reader of the list', () => {
    const { graph, told, postIsKept, stop } = watch();

    graph.crud.upsert({
      bucketKey: 'comments',
      id: 'c3',
      partial: { id: 'c3', body: 'third', author: 'u2' }
    });
    graph.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c3']
    });

    expect(told).toEqual({ post: 0, comments: 0, author: 0, list: 1 });
    expect(postIsKept()).toBe(true);
    stop();
  });

  test('the post changes its title: only its reader', () => {
    const { graph, told, postIsKept, stop } = watch();

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Hello!' }
    });

    expect(told).toEqual({ post: 1, comments: 0, author: 0, list: 0 });
    expect(postIsKept()).toBe(false);
    stop();
  });

  test('the post gets another author: its reader, and the new atom is there', () => {
    const { graph, told, stop } = watch();
    const { linkedEntityAtom } = graph.selectors;

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { author: 'u2' }
    });

    expect(told).toEqual({ post: 1, comments: 0, author: 0, list: 0 });
    expect(
      fieldOf(graph.store.get(linkedEntityAtom('posts', 'p1')), 'author')
    ).toBe(linkedEntityAtom('users', 'u2'));
    stop();
  });

  test('another post changes: nobody', () => {
    const { graph, told, postIsKept, stop } = watch();

    graph.crud.update({
      bucketKey: 'posts',
      id: 'p2',
      partial: { title: 'Second!' }
    });

    expect(told).toEqual({ post: 0, comments: 0, author: 0, list: 0 });
    expect(postIsKept()).toBe(true);
    stop();
  });
});

describe('the linked entity: data that contains itself', () => {
  test('a user in her own contact list ends, at her own atom', () => {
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
    const list = store.get(asAtom(fieldOf(store.get(adaAtom), 'contactList')));
    const contacts = elementsOf(store.get(asAtom(fieldOf(list, 'contacts'))));

    expect(fieldOf(store.get(adaAtom), 'name')).toBe('Ada');
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toBe(adaAtom);
  });
});
