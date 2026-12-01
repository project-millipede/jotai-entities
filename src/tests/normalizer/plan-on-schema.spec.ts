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

describe('a schema carries its plan', () => {
  test('locking makes the plan, from the definition', () => {
    const { post } = createSchemas();

    post.lockDefinition();
    const { plan } = post;

    expect(plan.schema).toBe(post);
    expect(plan.definition).toBe(post.definition);
    expect(plan.slots.map(slot => slot.path)).toEqual(['author', 'comments']);
    expect(plan.fields.map(entry => entry.field)).toEqual([
      'author',
      'comments'
    ]);
  });

  test('a define before the lock is part of the plan', () => {
    const { user, tag, post } = createSchemas();

    post.define({ tags: [tag] });
    user.define(self => ({ friends: [self] }));
    post.lockDefinition();
    user.lockDefinition();

    expect(post.plan.slots.map(slot => slot.path)).toEqual([
      'author',
      'comments',
      'tags'
    ]);
    expect(user.plan.slots.map(slot => slot.path)).toEqual(['friends']);
    // The plan belongs to the schema and to the definition it has now.
    expect(post.plan.schema).toBe(post);
    expect(post.plan.definition).toBe(post.definition);
  });

  test('reading the plan again gives the same plan', () => {
    const { post } = createSchemas();
    post.lockDefinition();

    expect(post.plan).toBe(post.plan);
  });

  test('the plan holds the list paths: the lists reached through fields only', () => {
    const { user, tag, comment } = createSchemas();
    const post = schema<Post>().entity('posts', {
      author: user,
      comments: [comment],
      tags: [tag],
      meta: { editors: [user], reviewer: user },
      rows: [{ members: [user] }]
    });
    post.lockDefinition();
    user.lockDefinition();

    // `author` and `meta.reviewer` are single; `rows[].members` is one list
    // per row, with no single path to it.
    expect(post.plan.listPaths).toEqual(['comments', 'tags', 'meta.editors']);
    expect(user.plan.listPaths).toEqual([]);
  });
});

describe('locking a schema: lockDefinition freezes, plan only reads', () => {
  test('a schema that is not locked has no plan to read', () => {
    const { post } = createSchemas();

    expect(() => post.plan).toThrow(
      new TypeError(
        'Bucket "posts": its plan was read before its definition was locked.'
      )
    );
    // Reading did not lock it.
    expect(() => post.define({ author: undefined })).not.toThrow();
  });

  test('a define that changes the relations is rejected after the lock', () => {
    const { tag, post } = createSchemas();
    post.lockDefinition();
    const { plan } = post;

    expect(() => post.define({ tags: [tag] })).toThrow(
      new TypeError(lockedMessage('posts', 'added: "tags"'))
    );
    expect(post.plan).toBe(plan);
    expect(Object.keys(post.definition)).toEqual(['author', 'comments']);
  });

  test('a define that repeats the relations passes, and nothing is replaced', () => {
    const { user, comment, post } = createSchemas();
    post.lockDefinition();
    const { plan, definition } = post;

    expect(() =>
      post.define({ author: user, comments: [comment] })
    ).not.toThrow();

    expect(post.plan).toBe(plan);
    expect(post.definition).toBe(definition);
  });

  test('locking again changes nothing', () => {
    const { post } = createSchemas();
    post.lockDefinition();
    const { plan } = post;

    post.lockDefinition();

    expect(post.plan).toBe(plan);
  });

  test('locking a schema does not lock the schemas it leads to', () => {
    const { user, post } = createSchemas();

    post.lockDefinition();

    // `post` points at `user`; `user` is still open.
    expect(() => user.plan).toThrow(TypeError);
    expect(() => user.define(self => ({ friends: [self] }))).not.toThrow();
    user.lockDefinition();
    expect(user.plan.slots.map(slot => slot.path)).toEqual(['friends']);
  });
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

  test('a schema the root does not reach stays open', () => {
    const { user, tag, post } = createSchemas();

    normalize(createPost(), post);

    expect(() => tag.define({})).not.toThrow();
    // A schema of its own for the same bucket is another schema.
    const otherUser = schema<User>().entity('users');
    expect(() => otherUser.define(self => ({ friends: [self] }))).not.toThrow();
    expect(user.plan.slots).toEqual([]);
  });

  test('a define that repeats the relations still passes', () => {
    const { user, comment, post } = createSchemas();

    normalize(createPost(), post);

    expect(() =>
      post.define({ author: user, comments: [comment] })
    ).not.toThrow();
  });

  test('after a rejected define the walks go on as before', () => {
    const { tag, post } = createSchemas();
    const first = normalize(createPost(), post);

    expect(() => post.define({ tags: [tag] })).toThrow(TypeError);

    const second = normalize(createPost(), post);
    expect(second).toEqual(first);
    expect(denormalize(second.result, post, second.entities)).toEqual(
      createPost()
    );
  });
});

describe('a root is prepared once', () => {
  test('preparing a root compiles it to the node a walk starts from', () => {
    const { user, post } = createSchemas();

    expect(prepareSchemasOf([post])).toEqual({
      kind: 'entityList',
      target: post
    });
    expect(prepareSchemasOf(post)).toEqual({ kind: 'entity', target: post });
    expect(prepareSchemasOf({ feed: [post], me: user })).toEqual({
      kind: 'plainObject',
      fields: [
        { field: 'feed', node: { kind: 'entityList', target: post } },
        { field: 'me', node: { kind: 'entity', target: user } }
      ]
    });
  });

  test('preparing the same root again gives the node of the first time', () => {
    const { post } = createSchemas();
    const root = [post];

    expect(prepareSchemasOf(root)).toBe(prepareSchemasOf(root));
    expect(prepareSchemasOf(post)).toBe(prepareSchemasOf(post));
  });

  test('a root written anew is another root, with the same content', () => {
    const { post } = createSchemas();

    const first = prepareSchemasOf([post]);
    const second = prepareSchemasOf([post]);

    expect(second).not.toBe(first);
    expect(second).toEqual(first);
  });

  test('preparing a root locks every schema it reaches', () => {
    const { user, tag, comment, post } = createSchemas();

    prepareSchemasOf([post]);

    expect(() => post.define({ tags: [tag] })).toThrow(TypeError);
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(TypeError);
    expect(() => comment.define({ author: undefined })).toThrow(TypeError);
    expect(() => tag.define({})).not.toThrow();
  });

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

  test('a second root locks what the first one did not reach', () => {
    type Team = { id: string; lead?: User; tags?: Tag[] };
    const { user, tag, post } = createSchemas();
    const team = schema<Team>().entity('teams', { lead: user, tags: [tag] });

    prepareSchemasOf(post);

    // `post` does not reach `tag`: it is still open, and takes a change.
    expect(() => tag.define(self => ({ parent: self }))).not.toThrow();

    // `team` reaches `user`, which the first root locked, and `tag`.
    prepareSchemasOf([team]);

    expect(() => tag.define({ parent: undefined })).toThrow(
      new TypeError(lockedMessage('tags', 'removed: "parent"'))
    );
    expect(() => team.define({ lead: undefined })).toThrow(TypeError);
    expect(() => user.define(self => ({ friends: [self] }))).toThrow(TypeError);
  });

  test('normalize and denormalize give the same, call after call, by one root', () => {
    const { post } = createSchemas();
    const root = [post];

    const first = normalize([createPost()], root);
    const second = normalize([{ id: 'p2', title: 'Second' }], root);

    expect(first.result).toEqual(['p1']);
    expect(second.result).toEqual(['p2']);
    expect(Object.keys(second.entities.posts)).toEqual(['p2']);
    expect(denormalize(first.result, root, first.entities)).toEqual([
      createPost()
    ]);
    expect(denormalize(first.result, root, first.entities)).toEqual([
      createPost()
    ]);
  });
});
