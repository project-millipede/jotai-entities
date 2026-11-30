import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema as realSchema } from '../../normalizer';
import {
  denormalizeTyped,
  listOf,
  normalizeTyped,
  schema
} from '../../normalizer/typed-walk';
import type { Dictionary } from '../../normalizer';
import { describeSteps } from '../shared/describe-steps';
import { forgetField } from '../shared/forget-field';
import type { Pair, SomeStep, Typed } from '../../normalizer/typed-walk';

// =====================================================================
// 1. Relations inside plain objects.
// =====================================================================
type User = { id: string; name: string };
type Meta = { note: string; editors: User[] };
type Product = { id: string; label: string };
type Item = { amount: number; product: Product };
type Wish = { id: string; owner: User };
type Post = {
  id: string;
  title: string;
  author: User;
  meta: Meta;
  items?: Item[];
};

const realUser = realSchema<User>().entity('users');
const realProduct = realSchema<Product>().entity('products');
const realPost = realSchema<Post>().entity('posts', {
  author: realUser,
  meta: { editors: [realUser] },
  items: [{ product: realProduct }]
});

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
  test('writing gives what the real engine gives', () => {
    const typed = normalizeTyped(createPost(), post);
    const real = normalize(createPost(), realPost);

    expect(typed.result).toEqual(real.result);
    expect(typed.entities).toEqual(real.entities);
  });

  test('reading gives the data back, and what the real engine gives', () => {
    const { result, entities } = normalizeTyped(createPost(), post);

    const typed = denormalizeTyped(result, post, entities);
    const real = denormalize(result, realPost, entities);

    expect(typed).toEqual(createPost());
    expect(typed).toEqual(real);
  });

  test('the stored form and the result are typed through the plain objects', () => {
    const { result, entities } = normalizeTyped(createPost(), post);

    // Stored: ids inside the plain object, the plain fields kept.
    const editorIds: string[] | undefined = entities.posts['p1']?.meta.editors;
    const note: string | undefined = entities.posts['p1']?.meta.note;
    const productId: string | undefined =
      entities.posts['p1']?.items?.[0]?.product;
    const amount: number | undefined = entities.posts['p1']?.items?.[0]?.amount;

    // Read: entities inside the plain object.
    const back = denormalizeTyped(result, post, entities);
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
      const back: Post = denormalizeTyped('p1', wrong, { posts: {}, users: {} });
      return back;
    };

    expect(calls).toBeTypeOf('function');
  });
});

// =====================================================================
// 2. A circle of three schemas.
// =====================================================================
type Team = { id: string; name: string; lead?: Person };
type Person = { id: string; name: string; desk?: Desk };
type Desk = { id: string; floor: number; team?: Team };

const realTeam = realSchema<Team>().entity('teams');
const realPerson = realSchema<Person>().entity('people');
const realDesk = realSchema<Desk>().entity('desks');
const realTeamDone = realTeam.define({ lead: realPerson });
realPerson.define({ desk: realDesk });
realDesk.define({ team: realTeam });

// A team has a lead, who has a desk, which belongs to a team again.
const team = schema<Team>().entityWithSelf('teams', {}, self => ({
  lead: schema<Person>().entity('people', {
    desk: schema<Desk>().entity('desks', { team: self })
  })
}));
// The other two as schemas of their own.
const desk = schema<Desk>().entity('desks', { team });
const person = schema<Person>().entity('people', { desk });

const createTeams = (): Team => ({
  id: 't1',
  name: 'Core',
  lead: {
    id: 'h1',
    name: 'Ada',
    desk: {
      id: 'd1',
      floor: 3,
      team: { id: 't2', name: 'Docs', lead: { id: 'h2', name: 'Bob' } }
    }
  }
});

const createRing = (): Team => {
  const core: Team = { id: 't1', name: 'Core' };
  const ada: Person = { id: 'h1', name: 'Ada' };
  const corner: Desk = { id: 'd1', floor: 3 };
  core.lead = ada;
  ada.desk = corner;
  corner.team = core;

  return core;
};

describe('typed walk: a circle of three schemas', () => {
  test('a tree goes there and back, as with the real engine', () => {
    const typed = normalizeTyped(createTeams(), team);
    const real = normalize(createTeams(), realTeamDone);

    expect(typed.result).toBe('t1');
    expect(typed.entities).toEqual(real.entities);

    const back = denormalizeTyped(typed.result, team, typed.entities);
    expect(back).toEqual(createTeams());
  });

  test('the types are worked out through the whole circle', () => {
    const { result, entities } = normalizeTyped(createTeams(), team);

    const leadId: string | undefined = entities.teams['t1']?.lead;
    const deskId: string | undefined = entities.people['h1']?.desk;
    const teamId: string | undefined = entities.desks['d1']?.team;

    const back = denormalizeTyped(result, team, entities);
    const far: string | undefined = back.lead?.desk?.team?.lead?.name;

    expect([leadId, deskId, teamId]).toEqual(['h1', 'd1', 't2']);
    expect(far).toBe('Bob');
  });

  test('each of the three can be the root', () => {
    const ada: Person = {
      id: 'h1',
      name: 'Ada',
      desk: { id: 'd1', floor: 3, team: { id: 't1', name: 'Core' } }
    };

    const typed = normalizeTyped(ada, person);
    const real = normalize(ada, realPerson);
    expect(typed.entities).toEqual(real.entities);

    const back: Person = denormalizeTyped(typed.result, person, typed.entities);
    expect(back).toEqual(ada);

    const corner = normalizeTyped({ id: 'd9', floor: 1 }, desk);
    expect(corner.entities.desks['d9']?.floor).toBe(1);
  });

  test('data that goes round the circle ends, in both directions', () => {
    const typed = normalizeTyped(createRing(), team);
    const real = normalize(createRing(), realTeamDone);
    expect(typed.entities).toEqual(real.entities);

    const back = denormalizeTyped(typed.result, team, typed.entities);
    const realBack = denormalize(real.result, realTeamDone, real.entities);

    expect(back.lead?.desk?.team).toBe(back);
    expect(realBack.lead?.desk?.team).toBe(realBack);
    expect(back).toEqual(realBack);
  });
});

// =====================================================================
// 3. Relations to schemas that know nothing of each other.
//    Found while trying the plain objects: an earlier form of the
//    typed walk refused `{ customer: user, product }`.
// =====================================================================
type Shop = { id: string; name: string };
type Order = {
  id: string;
  customer: User;
  product: Product;
  gifts?: Product[];
};
// A member has a shop and a first order; the order's customer is a member.
type Member = { id: string; name: string; shop?: Shop; first?: MemberOrder };
type MemberOrder = { id: string; product: Product; customer?: Member };

const realOrder = realSchema<Order>().entity('orders', {
  customer: realUser,
  product: realProduct,
  gifts: [realProduct]
});

const order = schema<Order>().entity('orders', {
  customer: user,
  product,
  gifts: listOf(product)
});

const shop = schema<Shop>().entity('shops', {});
const member = schema<Member>().entityWithSelf('members', { shop }, self => ({
  first: schema<MemberOrder>().entity('memberOrders', {
    product,
    customer: self
  })
}));

describe('typed walk: relations to schemas that know nothing of each other', () => {
  test('two unrelated relations on one entity', () => {
    const input: Order = {
      id: 'o1',
      customer: { id: 'u1', name: 'Ada' },
      product: { id: 'x1', label: 'Pen' },
      gifts: [{ id: 'x2', label: 'Ink' }]
    };

    const typed = normalizeTyped(input, order);
    const real = normalize(input, realOrder);
    expect(typed.entities).toEqual(real.entities);

    // Both buckets are in the type.
    const name: string | undefined = typed.entities.users['u1']?.name;
    const label: string | undefined = typed.entities.products['x2']?.label;
    expect([name, label]).toEqual(['Ada', 'Ink']);

    const back: Order = denormalizeTyped(typed.result, order, typed.entities);
    expect(back).toEqual(input);
  });

  test('unrelated relations outside and inside the function of entityWithSelf', () => {
    const ada: Member = {
      id: 'm1',
      name: 'Ada',
      shop: { id: 's1', name: 'North' },
      first: { id: 'mo1', product: { id: 'x1', label: 'Pen' } }
    };

    const { result, entities } = normalizeTyped(ada, member);

    // Four buckets, each from another place of the definition.
    const shopName: string | undefined = entities.shops['s1']?.name;
    const productId: string | undefined = entities.memberOrders['mo1']?.product;
    const label: string | undefined = entities.products['x1']?.label;
    const firstId: string | undefined = entities.members['m1']?.first;
    expect([shopName, productId, label, firstId]).toEqual([
      'North',
      'x1',
      'Pen',
      'mo1'
    ]);

    const back = denormalizeTyped(result, member, entities);
    expect(back).toEqual(ada);
  });
});

// =====================================================================
// 4. A schema that is known only as "some schema".
// =====================================================================
describe('typed walk: a schema known only as some schema', () => {
  // Generic code: it knows nothing about the step but that it is one,
  // and that it creates the buckets it needs.
  const thereAndBack = <
    P extends Pair,
    Needs extends object,
    Buckets extends Needs
  >(
    root: Typed<P, Needs, Buckets>,
    input: P['out']
  ): P['out'] => {
    const { result, entities } = normalizeTyped(input, root);

    return denormalizeTyped(result, root, entities);
  };

  test('generic code walks any step, and keeps its types', () => {
    const ada = thereAndBack(user, { id: 'u1', name: 'Ada' });
    const name: string = ada.name;
    expect(name).toBe('Ada');

    const posts = thereAndBack(listOf(post), [createPost()]);
    const editor: string | undefined = posts[0]?.meta.editors[0]?.name;
    expect(editor).toBe('Ada');

    const core = thereAndBack(team, createTeams());
    expect(core).toEqual(createTeams());

    const calls = () => {
      // @ts-expect-error The input has to be what the step hands out.
      thereAndBack(user, { id: 'u1' });
    };
    expect(calls).toBeTypeOf('function');
  });

  test('steps of any type are held in one list and described', () => {
    const all: readonly SomeStep[] = [user, listOf(post), order, member, team];

    const described = describeSteps(all);

    expect([...described.keys()].sort()).toEqual([
      'desks',
      'memberOrders',
      'members',
      'orders',
      'people',
      'posts',
      'products',
      'shops',
      'teams',
      'users'
    ]);
    expect(described.get('posts')).toEqual(['meta.editors']);
    expect(described.get('orders')).toEqual(['gifts']);
    expect(described.get('drafts')).toBeUndefined();
  });

  test('a step seen as needing more buckets cannot be written through', () => {
    // A step that needs fewer buckets can stand where more are offered.
    // That is what lets steps be put together.
    const seenNeeding =
      <P extends Pair, Needs, Buckets>(step: Typed<P, Needs, Buckets>) =>
      <More>(): Typed<P, Needs & More, Buckets> =>
        step;
    const seenWide = seenNeeding(user)<
      Record<'products', Dictionary<Product>>
    >();

    const calls = () => {
      // @ts-expect-error The view needs `products`; nothing creates it.
      normalizeTyped({ id: 'u1', name: 'Ada' }, seenWide);

      // The same inside another schema: it needs what its relations need.
      const wish = schema<Wish>().entity('wishes', { owner: seenWide });
      // @ts-expect-error `wishes` and `users` are created, `products` not.
      normalizeTyped({ id: 'w1', owner: { id: 'u1', name: 'Ada' } }, wish);
    };
    expect(calls).toBeTypeOf('function');
  });

  test('a step cannot be seen as creating more buckets than it does', () => {
    const seenCreating =
      <P extends Pair, Needs, Buckets>(step: Typed<P, Needs, Buckets>) =>
      <More>(): Typed<P, Needs & More, Buckets & More> =>
        // @ts-expect-error The step does not create `More`.
        step;
    expect(seenCreating).toBeTypeOf('function');

    // The other way round is sound: it can be seen as creating fewer.
    const seenForgetting = <P extends Pair, Needs, Buckets>(
      step: Typed<P, Needs, Buckets>
    ): Typed<P, Needs> => step;
    expect(seenForgetting(user)).toBe(user);
  });

  test('a plain call names exactly the buckets that were created', () => {
    const { entities } = normalizeTyped({ id: 'u1', name: 'Ada' }, user);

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
// 5. A schema is complete when it is created.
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
  type Thread = { id: string; body: string; starter: User; replies?: Thread[] };

  const note = schema<Note>().entity('notes', {});

  const createPage = (): Page => ({
    id: 'g1',
    title: 'Page',
    author: { id: 'u1', name: 'Ada' },
    notes: [{ id: 'n1', body: 'first' }],
    info: { remark: 'draft', editors: [{ id: 'u2', name: 'Bob' }] }
  });

  const createThread = (): Thread => ({
    id: 't1',
    body: 'top',
    starter: { id: 'u1', name: 'Ada' },
    replies: [{ id: 't2', body: 'reply', starter: { id: 'u2', name: 'Bob' } }]
  });

  test('an entity keeps the relations it was created with', () => {
    const info = schema<Info>().object({ editors: listOf(user) });
    const relations = { author: user, notes: listOf(note), info };
    const page = schema<Page>().entity('pages', relations);

    const before = normalizeTyped(createPage(), page);

    forgetField(relations, 'notes');

    const after = normalizeTyped(createPage(), page);
    expect(after).toEqual(before);
    expect(after.entities.pages['g1']?.notes).toEqual(['n1']);
    expect(denormalizeTyped(after.result, page, after.entities)).toEqual(
      createPage()
    );

    const calls = () => {
      // @ts-expect-error A relation cannot be added to the object either.
      relations.reviewer = user;
    };
    expect(calls).toBeTypeOf('function');
  });

  test('a plain object with relations keeps them too', () => {
    const inner = { editors: listOf(user) };
    const info = schema<Info>().object(inner);
    const page = schema<Page>().entity('pages', {
      author: user,
      notes: listOf(note),
      info
    });

    const before = normalizeTyped(createPage(), page);

    forgetField(inner, 'editors');

    const after = normalizeTyped(createPage(), page);
    expect(after).toEqual(before);
    expect(after.entities.pages['g1']?.info.editors).toEqual(['u2']);
  });

  test('an entity with relations to itself keeps both groups', () => {
    const outer = { starter: user };
    const made: { replies?: unknown }[] = [];
    const thread = schema<Thread>().entityWithSelf('threads', outer, self => {
      const back = { replies: listOf(self) };
      made.push(back);

      return back;
    });

    const before = normalizeTyped(createThread(), thread);

    forgetField(outer, 'starter');
    for (const back of made) {
      forgetField(back, 'replies');
    }

    const after = normalizeTyped(createThread(), thread);
    expect(made).toHaveLength(1);
    expect(after).toEqual(before);
    expect(after.entities.threads['t1']).toEqual({
      id: 't1',
      body: 'top',
      starter: 'u1',
      replies: ['t2']
    });
  });

  test('a change before the first use does not reach a schema either', () => {
    // A schema makes its plan at its first use and keeps it. The tests
    // above use a schema once before they change the caller's object, so
    // only this order shows the copy: created, changed, then used.
    const inner = { editors: listOf(user) };
    const relations = {
      author: user,
      notes: listOf(note),
      info: schema<Info>().object(inner)
    };
    const page = schema<Page>().entity('pages', relations);

    const outer = { starter: user };
    const made: { replies?: unknown }[] = [];
    const thread = schema<Thread>().entityWithSelf('threads', outer, self => {
      const back = { replies: listOf(self) };
      made.push(back);

      return back;
    });

    forgetField(relations, 'notes');
    forgetField(inner, 'editors');
    forgetField(outer, 'starter');
    for (const back of made) {
      forgetField(back, 'replies');
    }

    expect(normalizeTyped(createPage(), page).entities.pages['g1']).toEqual({
      id: 'g1',
      title: 'Page',
      author: 'u1',
      notes: ['n1'],
      info: { remark: 'draft', editors: ['u2'] }
    });
    expect(
      normalizeTyped(createThread(), thread).entities.threads['t1']
    ).toEqual({ id: 't1', body: 'top', starter: 'u1', replies: ['t2'] });
  });
});
