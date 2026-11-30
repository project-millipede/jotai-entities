import { describe, expect, test } from 'vitest';
import { schema } from '../../normalizer';
import { Denormalizer } from '../../normalizer/denormalize';
import { walkEntity } from '../../normalizer/entity-walk';
import type { EntityWalk } from '../../normalizer/entity-walk';
import { Normalizer } from '../../normalizer/normalize';
import { prepareRoot } from '../../normalizer/schema-plan';
import type { Dictionary, EntityFields } from '../../normalizer/types';
import { isEntityId } from '../../normalizer/utils';

/**
 * `walkEntity` is the entity step that `normalize` and `denormalize` share:
 * already visited, open, remember, go into the relations, close.
 *
 * 1. The first group runs it with a small walk written for the test, which
 *    notes every step it is asked to do. That shows the order of the steps
 *    without either real walk around it.
 * 2. The second group pins what the two real walks add to it.
 */

type Node = { id: string; next?: Node };

const createNodeSchema = () => {
  const nodeSchema = schema<Node>()
    .entity('nodes')
    .define(self => ({ next: self }));
  // `walkEntity` is called directly in this file, below the step that
  // locks the schemas a walk reaches. So the schema is locked here.
  nodeSchema.lockDefinition();

  return nodeSchema;
};

/**
 * A walk that reads its entities from a plain object and notes its steps.
 *
 * @param stored The entities by id, relations as ids.
 * @returns The walk and the list its steps are noted in.
 *
 * @example
 * const { walk, steps } = createNotingWalk({ a: { id: 'a' } });
 * walkEntity(walk, 'a', nodeSchema);
 * steps; // ['open a', 'close a']
 */
const createNotingWalk = (stored: Record<string, EntityFields>) => {
  const steps: string[] = [];

  const walk: EntityWalk<string, EntityFields> = {
    cache: new Map(),

    follow(value, node) {
      steps.push(`visit ${String(value)}`);

      return node.kind === 'single' && isEntityId(value)
        ? walkEntity(walk, value, node.target)
        : value;
    },

    openEntity(id) {
      steps.push(`open ${id}`);

      if (!Object.hasOwn(stored, id)) {
        return undefined;
      }

      const copy: EntityFields = { ...stored[id] };

      return { copy, remembered: copy };
    },

    closeEntity(copy) {
      steps.push(`close ${String(copy['id'])}`);
    }
  };

  return { walk, steps };
};

describe('walkEntity: the steps of the shared entity step', () => {
  test('one entity is opened, its relations are walked, then it is closed', () => {
    const nodeSchema = createNodeSchema();
    const { walk, steps } = createNotingWalk({
      a: { id: 'a', next: 'b' },
      b: { id: 'b' }
    });

    const result = walkEntity(walk, 'a', nodeSchema);

    expect(steps).toEqual(['open a', 'visit b', 'open b', 'close b', 'close a']);
    expect(result).toEqual({ id: 'a', next: { id: 'b' } });
  });

  test('an entity is remembered before its relations are walked', () => {
    const nodeSchema = createNodeSchema();
    // `a` points at itself.
    const { walk, steps } = createNotingWalk({ a: { id: 'a', next: 'a' } });

    const result = walkEntity(walk, 'a', nodeSchema);

    // Opened once: the visit that leads back finds what was remembered.
    expect(steps).toEqual(['open a', 'visit a', 'close a']);
    expect(result).toBeDefined();
    expect(result?.['next']).toBe(result);
  });

  test('an entity that was visited before is not opened again', () => {
    const nodeSchema = createNodeSchema();
    const { walk, steps } = createNotingWalk({ a: { id: 'a' } });

    const first = walkEntity(walk, 'a', nodeSchema);
    const second = walkEntity(walk, 'a', nodeSchema);

    expect(steps).toEqual(['open a', 'close a']);
    expect(second).toBe(first);
  });

  test('the same item through another schema is a visit of its own', () => {
    const { walk, steps } = createNotingWalk({ a: { id: 'a' } });

    const first = walkEntity(walk, 'a', createNodeSchema());
    const second = walkEntity(walk, 'a', createNodeSchema());

    expect(steps).toEqual(['open a', 'close a', 'open a', 'close a']);
    expect(second).not.toBe(first);
  });

  test('no entity to open ends the branch, and nothing is remembered', () => {
    const nodeSchema = createNodeSchema();
    const { walk, steps } = createNotingWalk({});

    const first = walkEntity(walk, 'gone', nodeSchema);
    const second = walkEntity(walk, 'gone', nodeSchema);

    expect(first).toBeUndefined();
    expect(second).toBeUndefined();
    // Asked again the second time: nothing was remembered, nothing closed.
    expect(steps).toEqual(['open gone', 'open gone']);
  });

  test('a relation field the entity does not have is not walked', () => {
    const nodeSchema = createNodeSchema();
    const { walk, steps } = createNotingWalk({ a: { id: 'a' } });

    walkEntity(walk, 'a', nodeSchema);

    expect(steps).toEqual(['open a', 'close a']);
  });
});

describe('walkEntity: what the two walks add to it', () => {
  type User = { id: string; name: string };
  type Post = { id: string; title: string; author: User };

  const createSchemas = () => {
    const user = schema<User>().entity('users');
    const post = schema<Post>().entity('posts', { author: user });

    return { user, post };
  };

  test('normalize: a relation that already holds an id is left as it is', () => {
    const { post } = createSchemas();
    const normalizer = new Normalizer();

    const result = normalizer.follow(
      { id: 'p1', title: 'Hello', author: 'u1' },
      prepareRoot(post)
    );

    expect(result).toBe('p1');
    // No `users` bucket: there was no user object to take apart.
    expect(normalizer.entities).toEqual({
      posts: { p1: { id: 'p1', title: 'Hello', author: 'u1' } }
    });
  });

  test('normalize: an object without an id is refused', () => {
    const { post } = createSchemas();
    const normalizer = new Normalizer();

    // Where the schema says an entity belongs, an object is an entity, and
    // an entity has an id.
    expect(() =>
      normalizer.follow({ title: 'No id' }, prepareRoot(post))
    ).toThrow(
      new TypeError('Entity "posts": the id must be a string, got undefined.')
    );
    expect(normalizer.entities).toEqual({});
  });

  test('denormalize: an id that is not stored gives undefined', () => {
    const { post } = createSchemas();
    const denormalizer = new Denormalizer({
      posts: { p1: { id: 'p1', title: 'Hello', author: 'gone' } }
    });

    const result = denormalizer.follow('p1', prepareRoot(post));

    expect(result).toEqual({ id: 'p1', title: 'Hello', author: undefined });
  });

  test('denormalize: a bucket that holds null for an id gives undefined', () => {
    const { user } = createSchemas();
    const users: Dictionary<object> = {
      // @ts-expect-error a bucket holds objects; data from outside may not
      nulled: null
    };
    const denormalizer = new Denormalizer({ users });

    expect(denormalizer.follow('nulled', prepareRoot(user))).toBeUndefined();
  });

  test('denormalize: the stored entity is not written to', () => {
    const { post } = createSchemas();
    const storedPost = { id: 'p1', title: 'Hello', author: 'u1' };
    const denormalizer = new Denormalizer({
      posts: { p1: storedPost },
      users: { u1: { id: 'u1', name: 'Ada' } }
    });

    const result = denormalizer.follow('p1', prepareRoot(post));

    expect(result).toEqual({
      id: 'p1',
      title: 'Hello',
      author: { id: 'u1', name: 'Ada' }
    });
    expect(storedPost).toEqual({ id: 'p1', title: 'Hello', author: 'u1' });
  });
});
