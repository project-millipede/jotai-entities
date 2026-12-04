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

type User = { id: string; name: string; list?: ContactList };
type ContactList = { id: string; contacts: User[] };

const createUserInput = (): User => {
  const ada: User = { id: 'u1', name: 'Ada' };
  ada.list = { id: 'l1', contacts: [ada] };

  return ada;
};

describe('define: the bucket is typed from the newer version', () => {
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
});
