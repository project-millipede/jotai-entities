import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema as realSchema } from '../../normalizer';
import {
  denormalizeTyped,
  listOf,
  normalizeTyped,
  schema
} from '../../normalizer/typed-walk';

/**
 * The shapes of the consumer app: a comment that has comments, and a user
 * and a contact list that point at each other.
 */
type User = { id: string; name: string; contactList?: ContactList };
type ContactList = { id: string; contacts: User[] };
type Comment = { id: string; body: string; commenter: User; comments?: Comment[] };
type Post = { id: string; title: string; author: User; comments: Comment[] };

// ---------------------------------------------------------------------
// TODAY: the real engine.
// ---------------------------------------------------------------------
const realUser = realSchema<User>().entity('users');
const realContactList = realSchema<ContactList>().entity('contactLists', {
  contacts: [realUser]
});
// Only the schema that `define` returns knows the added relation in its type.
const realUserWithContacts = realUser.define({ contactList: realContactList });
const realComment = realSchema<Comment>()
  .entity('comments', { commenter: realUser })
  .define(self => ({ comments: [self] }));
const realPost = realSchema<Post>().entity('posts', {
  author: realUser,
  comments: [realComment]
});

// ---------------------------------------------------------------------
// THE TYPED WALK: no type is written, and the library holds no unchecked
// statement.
// ---------------------------------------------------------------------

// A user has a contact list, whose contacts are users again.
const user = schema<User>().entityWithSelf('users', {}, self => ({
  contactList: schema<ContactList>().entity('contactLists', {
    contacts: listOf(self)
  })
}));
// The contact list as a schema of its own.
const contactList = schema<ContactList>().entity('contactLists', {
  contacts: listOf(user)
});
// A comment has comments.
const comment = schema<Comment>().entityWithSelf(
  'comments',
  { commenter: user },
  self => ({ comments: listOf(self) })
);
const post = schema<Post>().entity('posts', {
  author: user,
  comments: listOf(comment)
});

const createTree = (): Post => {
  const ada: User = { id: 'u1', name: 'Ada' };
  const cy: User = {
    id: 'u3',
    name: 'Cy',
    contactList: { id: 'l2', contacts: [ada] }
  };
  const bob: User = {
    id: 'u2',
    name: 'Bob',
    contactList: { id: 'l1', contacts: [ada, cy] }
  };

  return {
    id: 'p1',
    title: 'First',
    author: bob,
    comments: [
      {
        id: 'c1',
        body: 'Hi',
        commenter: ada,
        comments: [{ id: 'c2', body: 'Yes', commenter: bob }]
      }
    ]
  };
};

// Ada is in her own contact list.
const createCircle = (): User => {
  const ada: User = { id: 'u1', name: 'Ada' };
  ada.contactList = { id: 'l1', contacts: [ada] };

  return ada;
};

describe('typed walk: the shapes of the consumer app', () => {
  test('data without a circle: there and back, like the real engine', () => {
    const typed = normalizeTyped(createTree(), post);
    const real = normalize(createTree(), realPost);

    expect(typed.result).toEqual(real.result);
    expect(typed.entities).toEqual(real.entities);

    const back: Post = denormalizeTyped(typed.result, post, typed.entities);
    expect(back).toEqual(createTree());
  });

  test('the types are worked out, through both circles', () => {
    const typed = normalizeTyped(createTree(), post);
    const back = denormalizeTyped(typed.result, post, typed.entities);

    // The buckets: relation fields hold ids.
    const listId: string | undefined = typed.entities.users['u2']?.contactList;
    const contactIds: string[] | undefined =
      typed.entities.contactLists['l1']?.contacts;
    const replyIds: string[] | undefined = typed.entities.comments['c1']?.comments;
    // The result: author, list, user, list, user.
    const deepest: string | undefined =
      back.author.contactList?.contacts[1]?.contactList?.contacts[0]?.name;

    expect(listId).toBe('l1');
    expect(contactIds).toEqual(['u1', 'u3']);
    expect(replyIds).toEqual(['c2']);
    expect(deepest).toBe('Ada');
  });

  test('the contact list as a root of its own', () => {
    const list: ContactList = { id: 'l1', contacts: [{ id: 'u1', name: 'Ada' }] };

    const typed = normalizeTyped(list, contactList);
    const real = normalize(list, realContactList);
    expect(typed.entities).toEqual(real.entities);

    const back: ContactList = denormalizeTyped(typed.result, contactList, typed.entities);
    expect(back).toEqual(list);
  });

  test('data that contains itself: writing ends', () => {
    const typed = normalizeTyped(createCircle(), user);
    const real = normalize(createCircle(), realUserWithContacts);

    expect(typed.result).toBe('u1');
    expect(typed.entities).toEqual(real.entities);
  });

  test('data that contains itself: reading ends, with one object per entity', () => {
    const { result, entities } = normalizeTyped(createCircle(), user);

    // The real engine hands back the object it is still building.
    const real = denormalize(result, realUserWithContacts, entities);
    expect(real.contactList?.contacts[0]).toBe(real);

    // The typed walk does the same.
    const typed = denormalizeTyped(result, user, entities);
    expect(typed.contactList?.contacts[0]).toBe(typed);
    expect(typed).toEqual(real);
  });

  test('a relation that does not fit the declared type is refused at the call', () => {
    const calls = () => {
      // @ts-expect-error One user where a list of users is declared.
      schema<User>().entityWithSelf('users', {}, self => ({
        contactList: schema<ContactList>().entity('contactLists', {
          contacts: self
        })
      }));
    };

    expect(calls).toBeTypeOf('function');
  });
});
