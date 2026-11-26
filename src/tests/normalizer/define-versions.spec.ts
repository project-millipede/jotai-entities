import { describe, expect, expectTypeOf, test } from 'vitest';
import { normalize, schema } from '../../normalizer';

/**
 * A `define` gives a schema a second version in the types: the one before
 * and the one after. Where both are reached from one root, the bucket is
 * typed from the newer one.
 *
 * 1. The function form marks `self`, so the older version is never reached.
 * 2. The object form has no mark: the older version sits inside the newer
 *    one. It is left out where the buckets are merged.
 */

type Comment = { id: string; body: string; comments?: Comment[] };
type User = { id: string; name: string; list?: ContactList };
type ContactList = { id: string; contacts: User[] };

const commentInput: Comment = {
  id: 'c1',
  body: 'First',
  comments: [{ id: 'c2', body: 'Reply' }]
};

const createUserInput = (): User => {
  const ada: User = { id: 'u1', name: 'Ada' };
  ada.list = { id: 'l1', contacts: [ada] };

  return ada;
};

describe('define: the bucket is typed from the newer version', () => {
  test('an entity that points at itself, function form', () => {
    const comment = schema<Comment>()
      .entity('comments')
      .define(self => ({ comments: [self] }));

    const { c1 } = normalize(commentInput, comment).entities.comments;

    expectTypeOf(c1).toEqualTypeOf<
      { id: string; body: string; comments?: string[] } | undefined
    >();
    expect(c1).toEqual({ id: 'c1', body: 'First', comments: ['c2'] });
  });

  test('an entity that points at itself, object form', () => {
    const base = schema<Comment>().entity('comments');
    const comment = base.define({ comments: [base] });

    const { c1 } = normalize(commentInput, comment).entities.comments;

    expectTypeOf(c1).toEqualTypeOf<
      { id: string; body: string; comments?: string[] } | undefined
    >();
    expect(c1).toEqual({ id: 'c1', body: 'First', comments: ['c2'] });
  });

  test('two entities that point at each other, read from the defined one', () => {
    const user = schema<User>().entity('users');
    const contactList = schema<ContactList>().entity('lists', {
      contacts: [user]
    });
    const userWithList = user.define({ list: contactList });

    const { users, lists } = normalize(
      createUserInput(),
      userWithList
    ).entities;
    const { u1 } = users;
    const { l1 } = lists;

    expectTypeOf(u1).toEqualTypeOf<
      { id: string; name: string; list?: string } | undefined
    >();
    expectTypeOf(l1).toEqualTypeOf<
      { id: string; contacts: string[] } | undefined
    >();
    expect(u1).toEqual({ id: 'u1', name: 'Ada', list: 'l1' });
    expect(l1).toEqual({ id: 'l1', contacts: ['u1'] });
  });

  test('read from the other one, the types know only the older version', () => {
    const user = schema<User>().entity('users');
    const contactList = schema<ContactList>().entity('lists', {
      contacts: [user]
    });
    user.define({ list: contactList });

    // `contactList` was typed before the `define`. Its `user` has no
    // relations in the types, although it has one at run time.
    const { list: listInput } = createUserInput();
    const { users = {} } = listInput
      ? normalize(listInput, contactList).entities
      : {};
    const { u1 } = users;

    expectTypeOf(u1).toEqualTypeOf<
      { id: string; name: string; list?: ContactList } | undefined
    >();
    // At run time the relation is there: the list is stored as an id.
    expect(u1).toEqual({ id: 'u1', name: 'Ada', list: 'l1' });
  });
});
