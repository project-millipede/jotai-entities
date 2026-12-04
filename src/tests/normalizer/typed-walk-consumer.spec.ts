import { describe, expect, test } from 'vitest';
import { denormalize, normalize } from '../../normalizer';
import { listOf, schema } from '../../normalizer/typed-walk';

/**
 * The shapes of the consumer app: a comment that has comments, and a user
 * and a contact list that point at each other.
 */
type User = { id: string; name: string; contactList?: ContactList };
type ContactList = { id: string; contacts: User[] };
type Comment = { id: string; body: string; commenter: User; comments?: Comment[] };
type Post = { id: string; title: string; author: User; comments: Comment[] };

// ---------------------------------------------------------------------
// THE TYPED WALK: no type is written.
// ---------------------------------------------------------------------

// A user has a contact list, whose contacts are users again.
const user = schema<User>().entityWithSelf('users', {}, self => ({
  contactList: schema<ContactList>().entity('contactLists', {
    contacts: listOf(self)
  })
}));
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

describe('typed walk: the shapes of the consumer app', () => {
  test('the types are worked out, through both circles', () => {
    const typed = normalize(createTree(), post);
    const back = denormalize(typed.result, post, typed.entities);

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
});
