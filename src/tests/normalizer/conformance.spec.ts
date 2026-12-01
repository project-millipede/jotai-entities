import { describe, expect, test } from 'vitest';
import { schema } from '../../normalizer';
import { isFreeOfEntities, isFreeOfIds } from '../../normalizer/conformance';

/**
 * `normalize` and `denormalize` hand their result on only when every place
 * the walk filled holds what the plan says. These tests hold the check the
 * walks make at each place:
 *
 * 1. After `normalize`: no entity is left where an id belongs.
 * 2. After `denormalize`: no id is left where an entity belongs.
 *
 * The values are written by hand, so a wrong walk can be shown without one.
 */

type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };

const user = schema<User>().entity('users');
const comment = schema<Comment>().entity('comments', { author: user });

describe('conformance: one place, as the walks look at it', () => {
  test('after normalize: an id passes, an entity left in its place does not', () => {
    expect(isFreeOfEntities('u1', { kind: 'entity', target: user })).toBe(true);
    expect(isFreeOfEntities(undefined, { kind: 'entity', target: user })).toBe(true);
    expect(isFreeOfEntities({ id: 'u1' }, { kind: 'entity', target: user })).toBe(
      false
    );
  });

  test('after normalize: a list of ids passes, one with an entity in it does not', () => {
    expect(isFreeOfEntities(['c1', 'c2'], { kind: 'entityList', target: comment })).toBe(
      true
    );
    expect(
      isFreeOfEntities(['c1', { id: 'c2' }], { kind: 'entityList', target: comment })
    ).toBe(false);
  });

  test('after denormalize: an entity passes, an id left in its place does not', () => {
    expect(
      isFreeOfIds({ id: 'u1', name: 'Ada' }, { kind: 'entity', target: user })
    ).toBe(true);
    expect(isFreeOfIds(undefined, { kind: 'entity', target: user })).toBe(true);
    expect(isFreeOfIds('u1', { kind: 'entity', target: user })).toBe(false);
  });

  test('after denormalize: a list of entities passes, one with an id in it does not', () => {
    expect(
      isFreeOfIds([{ id: 'c1' }, undefined], { kind: 'entityList', target: comment })
    ).toBe(true);
    expect(
      isFreeOfIds([{ id: 'c1' }, 'c2'], { kind: 'entityList', target: comment })
    ).toBe(false);
  });
});
