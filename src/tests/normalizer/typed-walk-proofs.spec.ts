import { describe, expect, test } from 'vitest';
import { denormalize, normalize } from '../../normalizer';
import { listOf, schema } from '../../normalizer/typed-walk';
import { forgetField } from '../shared/forget-field';

// =====================================================================
// 1. Relations inside plain objects.
// =====================================================================
type User = { id: string; name: string };
type Meta = { note: string; editors: User[] };
type Product = { id: string; label: string };
type Item = { amount: number; product: Product };
type Post = {
  id: string;
  title: string;
  author: User;
  meta: Meta;
  items?: Item[];
};

const user = schema<User>().entity('users', {});
const product = schema<Product>().entity('products', {});
const post = schema<Post>().entity('posts', {
  author: user,
  meta: schema<Meta>().object({ editors: listOf(user) }),
  items: listOf(schema<Item>().object({ product }))
});

const createPost = (): Post => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };

  return {
    id: 'p1',
    title: 'Hello world',
    author: ada,
    meta: { note: 'draft', editors: [ada, bob] },
    items: [
      { amount: 2, product: { id: 'x1', label: 'Pen' } },
      { amount: 1, product: { id: 'x2', label: 'Ink' } }
    ]
  };
};

describe('typed walk: relations inside plain objects', () => {
  test('the stored form and the result are typed through the plain objects', () => {
    const { result, entities } = normalize(createPost(), post);

    // Stored: ids inside the plain object, the plain fields kept.
    const editorIds: string[] | undefined = entities.posts['p1']?.meta.editors;
    const note: string | undefined = entities.posts['p1']?.meta.note;
    const productId: string | undefined =
      entities.posts['p1']?.items?.[0]?.product;
    const amount: number | undefined = entities.posts['p1']?.items?.[0]?.amount;

    // Read: entities inside the plain object.
    const back = denormalize(result, post, entities);
    const editorName: string | undefined = back.meta.editors[1]?.name;
    const label: string | undefined = back.items?.[1]?.product.label;

    expect(editorIds).toEqual(['u1', 'u2']);
    expect(note).toBe('draft');
    expect(productId).toBe('x1');
    expect(amount).toBe(2);
    expect(editorName).toBe('Bob');
    expect(label).toBe('Ink');
  });

  test('a relation that does not fit is refused at the first use', () => {
    const wrong = schema<Post>().entity('posts', {
      // One user where a list of users is declared.
      meta: schema<Meta>().object({ editors: user })
    });

    const calls = () => {
      // @ts-expect-error The schema hands out `editors: User`, not `User[]`.
      const back: Post = denormalize('p1', wrong, { posts: {}, users: {} });
      return back;
    };

    expect(calls).toBeTypeOf('function');
  });
});

// =====================================================================
// 2. A schema that is known only as "some schema".
// =====================================================================
describe('typed walk: a schema known only as some schema', () => {
  test('a plain call names exactly the buckets that were created', () => {
    const { entities } = normalize({ id: 'u1', name: 'Ada' }, user);

    expect(Object.keys(entities)).toEqual(['users']);
    const name: string | undefined = entities.users['u1']?.name;
    expect(name).toBe('Ada');

    const calls = () => {
      // @ts-expect-error `products` is not among the buckets of a user.
      return entities.products;
    };
    expect(calls()).toBeUndefined();
  });
});

// =====================================================================
// 3. A schema is complete when it is created.
//
// A schema copies the relations it is given. The object that was passed
// in can be changed afterwards (`forgetField`); the schema does not
// follow it.
// =====================================================================
describe('typed walk: a schema is complete when it is created', () => {
  type Note = { id: string; body: string };
  type Info = { remark: string; editors: User[] };
  type Page = {
    id: string;
    title: string;
    author: User;
    notes: Note[];
    info: Info;
  };

  const note = schema<Note>().entity('notes', {});

  const createPage = (): Page => ({
    id: 'g1',
    title: 'Page',
    author: { id: 'u1', name: 'Ada' },
    notes: [{ id: 'n1', body: 'first' }],
    info: { remark: 'draft', editors: [{ id: 'u2', name: 'Bob' }] }
  });

  test('an entity keeps the relations it was created with', () => {
    const info = schema<Info>().object({ editors: listOf(user) });
    const relations = { author: user, notes: listOf(note), info };
    const page = schema<Page>().entity('pages', relations);

    const before = normalize(createPage(), page);

    forgetField(relations, 'notes');

    const after = normalize(createPage(), page);
    expect(after).toEqual(before);
    expect(after.entities.pages['g1']?.notes).toEqual(['n1']);
    expect(denormalize(after.result, page, after.entities)).toEqual(
      createPage()
    );

    const calls = () => {
      // @ts-expect-error A relation cannot be added to the object either.
      relations.reviewer = user;
    };
    expect(calls).toBeTypeOf('function');
  });
});
