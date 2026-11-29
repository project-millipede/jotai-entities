import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema as planWalkSchema } from '../../normalizer';
import { Denormalizer } from '../../normalizer/denormalize';
import { Normalizer } from '../../normalizer/normalize';
import { prepareRoot } from '../../normalizer/schema-plan';
import type { EntityPlan, PlanNode } from '../../normalizer/schema-plan';
import type { EntitySchemaNode } from '../../normalizer/types';
import { listOf, normalizeTyped, schema } from '../../normalizer/typed-walk';
import type { SomeStep } from '../../normalizer/typed-walk';
import { isRecord } from '../../utils/guards';
import { forgetField } from '../shared/forget-field';

/**
 * A schema written with calls (`listOf`, `object`) states its plan itself:
 * nothing is worked out from the shape of a definition. These tests hold:
 *
 * 1. The plan it states is the plan compiled from the other notation.
 * 2. An entity that leads back to itself needs no second move.
 * 3. The plan walk can walk it, and gives what it gives today.
 */

type User = { id: string; name: string };
type Product = { id: string; label: string };
type Comment = { id: string; body: string; author: User };
type Meta = { note: string; owner: User; editors: User[] };
type Item = { amount: number; product: Product };
type Post = {
  id: string;
  title: string;
  author: User;
  comments: Comment[];
  meta: Meta;
  items: Item[];
};
type Reply = { id: string; body: string; replies?: Reply[] };

// Written with calls.
const user = schema<User>().entity('users', {});
const product = schema<Product>().entity('products', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  comments: listOf(comment),
  meta: schema<Meta>().object({ owner: user, editors: listOf(user) }),
  items: listOf(schema<Item>().object({ product }))
});
const reply = schema<Reply>().entityWithSelf('replies', {}, self => ({
  replies: listOf(self)
}));

// The same, in the notation the plan walk compiles.
const compiledUser = planWalkSchema<User>().entity('users');
const compiledProduct = planWalkSchema<Product>().entity('products');
const compiledComment = planWalkSchema<Comment>().entity('comments', {
  author: compiledUser
});
const compiledPost = planWalkSchema<Post>().entity('posts', {
  author: compiledUser,
  comments: [compiledComment],
  meta: { owner: compiledUser, editors: [compiledUser] },
  items: [{ product: compiledProduct }]
});
const compiledReply = planWalkSchema<Reply>()
  .entity('replies')
  .define(self => ({ replies: [self] }));

/** The entity a step stands for, as a plan node leads to it. */
const targetOf = (step: SomeStep): EntitySchemaNode => {
  const node = step.node();
  if (node.kind !== 'single') {
    throw new TypeError('Not the step of an entity.');
  }

  return node.target;
};

/**
 * A plan written out, with the bucket name where an entity stands, so that
 * two plans can be held against each other.
 */
const written = ({ fields, slots, listPaths }: EntityPlan): string =>
  JSON.stringify({ fields, slots, listPaths }, (key, value: unknown) =>
    key === 'target' && isRecord(value) ? value['key'] : value
  );

const createPost = (): Post => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const bob: User = { id: 'u2', name: 'Bob' };

  return {
    id: 'p1',
    title: 'Hello',
    author: ada,
    comments: [
      { id: 'c1', body: 'Nice', author: bob },
      { id: 'c2', body: 'Agreed', author: ada }
    ],
    meta: { note: 'draft', owner: bob, editors: [ada, bob] },
    items: [{ amount: 2, product: { id: 'x1', label: 'Pen' } }]
  };
};

describe('typed walk: a schema states its plan', () => {
  test('the plan it states is the plan compiled from the other notation', () => {
    prepareRoot(compiledPost);

    expect(written(targetOf(post).plan)).toBe(written(compiledPost.plan));
    expect(written(targetOf(comment).plan)).toBe(written(compiledComment.plan));
    expect(written(targetOf(user).plan)).toBe(written(compiledUser.plan));
    expect(targetOf(post).plan.listPaths).toEqual(['comments', 'meta.editors']);
  });

  test('an entity that leads back to itself: its plan leads to that entity', () => {
    prepareRoot(compiledReply);
    const target = targetOf(reply);
    const [replies] = target.plan.fields;

    expect(written(target.plan)).toBe(written(compiledReply.plan));
    expect(replies?.node).toEqual({ kind: 'list', target });
    // The same entity each time it is asked for.
    expect(targetOf(reply)).toBe(target);
  });

  test('an id is read with the check of the plan walk, and has to be there', () => {
    const target = targetOf(user);

    expect(target.key).toBe('users');
    expect(target.getId({ id: 'u1', name: 'Ada' })).toBe('u1');
    expect(() => target.getId({ id: 7 })).toThrow(
      new TypeError('Entity "users": the id must be a string, got number.')
    );
    // Stricter than a compiled schema, which leaves such an entity out.
    expect(() => target.getId({ name: 'Ada' })).toThrow(
      new TypeError('Entity "users": the id must be a string, got undefined.')
    );
  });

  test('an entity that is not stored is an error, not nothing', () => {
    // Stricter than a compiled schema, which gives `undefined`.
    expect(() => targetOf(user).fallback('u9')).toThrow(
      new TypeError('Bucket "users": no entity is stored under "u9".')
    );
  });
});

describe('typed walk: the plan walk walks a stated plan', () => {
  const root: PlanNode = listOf(post).node();

  test('writing gives what the compiled schema gives', () => {
    const walker = new Normalizer();
    const result = walker.follow([createPost()], root);
    const compiled = normalize([createPost()], [compiledPost]);

    expect(result).toEqual(compiled.result);
    expect(walker.entities).toEqual(compiled.entities);
    expect(walker.sound).toBe(true);
  });

  test('reading gives what the compiled schema gives', () => {
    const { result, entities } = normalize([createPost()], [compiledPost]);

    const walker = new Denormalizer(entities);
    const back = walker.follow(result, root);

    expect(back).toEqual(denormalize(result, [compiledPost], entities));
    expect(back).toEqual([createPost()]);
    expect(walker.sound).toBe(true);
  });

  test('data that points at itself ends, as with the compiled schema', () => {
    const first: Reply = { id: 'r1', body: 'First' };
    first.replies = [first];

    const walker = new Normalizer();
    const result = walker.follow(first, reply.node());

    expect(result).toBe('r1');
    expect(walker.entities).toEqual(normalize(first, compiledReply).entities);
  });
});

describe('typed walk: its two functions, on the plan walk', () => {
  test('the same entity twice: a plain object inside is merged', () => {
    type Profile = { city?: string; bio?: string };
    type Member = { id: string; name?: string; profile?: Profile };
    type Page = { id: string; owner: Member; editor: Member };

    const member = schema<Member>().entity('members', {});
    const page = schema<Page>().entity('pages', {
      owner: member,
      editor: member
    });

    const { entities } = normalizeTyped(
      {
        id: 'p1',
        owner: {
          id: 'm1',
          name: 'Ada',
          profile: { city: 'Vienna', bio: 'Writes.' }
        },
        editor: { id: 'm1', profile: { city: 'Graz' } }
      },
      page
    );

    // The one merge rule of the library: the later copy wins, field by
    // field, also inside a plain object.
    expect(entities.members['m1']).toEqual({
      id: 'm1',
      name: 'Ada',
      profile: { city: 'Graz', bio: 'Writes.' }
    });
  });

  test('an entity without an id is an error on writing', () => {
    // Data the compiler believes: its `id` is lost after it was typed.
    const nobody: User = { id: 'u9', name: 'Nobody' };
    forgetField(nobody, 'id');

    expect(() => normalizeTyped(nobody, user)).toThrow(
      new TypeError('Entity "users": the id must be a string, got undefined.')
    );
  });
});
