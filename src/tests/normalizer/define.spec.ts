import { describe, expect, test } from 'vitest';
import { normalize, schema } from '../../normalizer';

/**
 * `define` adds relations to an entity schema after it was created. It is
 * needed for relations that cannot be written at creation: an entity that
 * points at itself, or two entities that point at each other.
 *
 * 1. The schema stays the same object; its definition is replaced by a new
 *    object that holds the old relations and the added ones.
 * 2. Nothing that was passed in is changed.
 * 3. `normalize` reads the definition when it runs, so it uses a relation
 *    from the first call after the `define` that added it.
 */

type User = { id: string; name: string };

type Tag = { id: string };

type Comment = {
  id: string;
  body: string;
  author?: User;
  comments?: Comment[];
};

type Post = { id: string; title: string; author?: User; tags?: Tag[] };

describe('define: what it adds', () => {
  test('it returns the schema it was called on', () => {
    const user = schema<User>().entity('users');
    const post = schema<Post>().entity('posts');

    const defined = post.define({ author: user });

    expect(defined).toBe(post);
  });

  test('a relation added later is used by the next normalize', () => {
    const user = schema<User>().entity('users');
    const post = schema<Post>().entity('posts');
    const data: Post = {
      id: 'p1',
      title: 'Hello',
      author: { id: 'u1', name: 'Ada' }
    };

    expect(normalize(data, post).entities).toEqual({ posts: { p1: data } });

    post.define({ author: user });

    expect(normalize(data, post).entities).toEqual({
      posts: { p1: { id: 'p1', title: 'Hello', author: 'u1' } },
      users: { u1: { id: 'u1', name: 'Ada' } }
    });
  });

  test('a schema that points at itself points at the schema itself', () => {
    const comment = schema<Comment>()
      .entity('comments')
      .define(self => ({ comments: [self] }));

    const [element] = comment.definition.comments;

    expect(element).toBe(comment);
  });

  test('a relation defined again under the same field is replaced', () => {
    const user = schema<User>().entity('users');
    const author = schema<User>().entity('authors');
    const post = schema<Post>().entity('posts', { author: user });

    post.define({ author });

    expect(post.definition.author).toBe(author);
  });
});

describe('define: what it leaves alone', () => {
  test('the object passed to entity() is not changed', () => {
    const user = schema<User>().entity('users');
    const tag = schema<Tag>().entity('tags');
    const given = { author: user };
    const post = schema<Post>().entity('posts', given);

    post.define({ tags: [tag] });

    expect(Object.keys(given)).toEqual(['author']);
    expect(Object.keys(post.definition)).toEqual(['author', 'tags']);
  });

  test('two entities created from one object do not share their relations', () => {
    const user = schema<User>().entity('users');
    const tag = schema<Tag>().entity('tags');
    const given = { author: user };
    const post = schema<Post>().entity('posts', given);
    const comment = schema<Comment>().entity('comments', given);

    post.define({ tags: [tag] });

    expect(Object.keys(comment.definition)).toEqual(['author']);
  });
});

describe('define: a change can be seen', () => {
  test('define gives the schema a new definition object', () => {
    const user = schema<User>().entity('users');
    const post = schema<Post>().entity('posts');
    const before = post.definition;

    post.define({ author: user });

    expect(post.definition).not.toBe(before);
    // The object from before the define still says what it said.
    expect(Object.keys(before)).toEqual([]);
  });

  test('a schema nobody defines on keeps its definition object', () => {
    const user = schema<User>().entity('users');
    const post = schema<Post>().entity('posts', { author: user });
    const before = post.definition;

    normalize({ id: 'p1', title: 'Hello' }, post);

    expect(post.definition).toBe(before);
  });
});
