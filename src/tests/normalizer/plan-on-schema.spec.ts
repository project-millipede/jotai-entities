import { describe, expect, test } from 'vitest';
import { denormalize, normalize, schema } from '../../normalizer';
import { prepareSchemasOf } from '../../normalizer/schema-plan';

/**
 * A schema carries its plan. The plan is made when the schema is locked,
 * and a schema is locked at its first use.
 *
 * 1. The plan is made once, when the schema is locked (`lockDefinition`),
 *    from the definition the schema has at that moment. A `define` before
 *    that only replaces the definition.
 * 2. `plan` only reads it. A locked schema is final: a `define` may repeat
 *    the relations, and may not change them.
 * 3. A root is prepared at its first use (`prepareSchemasOf`): it is compiled,
 *    and every schema it reaches is locked. So the first `normalize` or
 *    `denormalize` with a root locks all those schemas, with or without an
 *    adapter.
 * 4. A prepared root is remembered for that root object. Every later call
 *    with it compiles nothing.
 */

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string; parent?: Tag };
type Comment = { id: string; body: string; author?: User };
type Post = {
  id: string;
  title: string;
  author?: User;
  comments?: Comment[];
  tags?: Tag[];
  meta?: { editors?: User[]; reviewer?: User };
  rows?: { members?: User[] }[];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const comment = schema<Comment>().entity('comments', { author: user });
  const post = schema<Post>().entity('posts', {
    author: user,
    comments: [comment]
  });

  return { user, tag, comment, post };
};

const lockedMessage = (bucket: string, changes: string): string =>
  `Bucket "${bucket}": its definition is locked, because entities were ` +
  `stored under it (${changes}). Define all relations before loading data.`;

const createPost = (): Post => ({
  id: 'p1',
  title: 'First',
  author: { id: 'u1', name: 'Ada' }
});

describe('the first use of a root locks every schema the root reaches', () => {
  test('normalize locks them all, also a schema no data has touched', () => {
    const { user, tag, comment, post } = createSchemas();

    // The post has no comments: no comment is taken apart.
    normalize(createPost(), post);

    expect(() => post.define({ tags: [tag] })).toThrow(
      new TypeError(lockedMessage('posts', 'added: "tags"'))
    );
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(
      new TypeError(lockedMessage('users', 'added: "friends"'))
    );
    // `comment` is reached through `post.comments`.
    expect(() => comment.define({ author: undefined })).toThrow(
      new TypeError(lockedMessage('comments', 'removed: "author"'))
    );
  });

  test('denormalize locks them all as well', () => {
    const { user, tag, comment, post } = createSchemas();
    const entities = {
      posts: { p1: { id: 'p1', title: 'First', author: 'u1' } },
      users: { u1: { id: 'u1', name: 'Ada' } },
      comments: {}
    };

    expect(denormalize('p1', post, entities)).toEqual(createPost());

    expect(() => post.define({ tags: [tag] })).toThrow(TypeError);
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(TypeError);
    expect(() => comment.define({ author: undefined })).toThrow(TypeError);
  });

});

describe('a root is prepared once', () => {
  test('a root of any shape locks what it reaches', () => {
    const first = createSchemas();
    prepareSchemasOf({ feed: [first.post], extra: { owner: first.user } });

    expect(() => first.post.define({ tags: [first.tag] })).toThrow(TypeError);
    expect(() => first.comment.define({ author: undefined })).toThrow(
      TypeError
    );

    // A list of lists, and a list of plain objects.
    const second = createSchemas();
    prepareSchemasOf([[second.tag]]);
    prepareSchemasOf([{ item: second.post }]);

    expect(() => second.tag.define(self => ({ parent: self }))).toThrow(
      TypeError
    );
    expect(() => second.post.define({ tags: [second.tag] })).toThrow(TypeError);
  });

});
