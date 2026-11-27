import { createStore } from 'jotai/vanilla';
import { describe, expect, test } from 'vitest';
import { createSchemaBoundGraphAdapter } from '../../adapter';
import { denormalize, normalize, schema } from '../../normalizer';

/**
 * A `define` that would change the relations of a schema after entities
 * were stored under it is rejected, before it takes effect.
 *
 * 1. The adapter locks the definition of a schema when it first writes an
 *    entity of that bucket (`lockDefinition`).
 * 2. A `define` on a locked definition may repeat its relations. One that
 *    adds, removes or re-targets a relation throws a `TypeError` at its own
 *    line, and the definition stays as it was.
 * 3. After a rejected `define` everything keeps working, on the relations
 *    the data was stored under.
 */

type User = { id: string; name: string; friends?: User[] };
type Tag = { id: string };
type Comment = { id: string; body: string };
type Post = {
  id: string;
  title: string;
  author?: User;
  comments?: Comment[];
  tags?: Tag[];
};

const createSchemas = () => {
  const user = schema<User>().entity('users');
  const tag = schema<Tag>().entity('tags');
  const comment = schema<Comment>().entity('comments');
  const post = schema<Post>().entity('posts', { author: user });

  return { user, tag, comment, post };
};

const createSetup = () => {
  const schemas = createSchemas();
  const store = createStore();
  const bound = createSchemaBoundGraphAdapter({
    store,
    schema: [schemas.post]
  });
  const bucketKeys = () => store.get(bound.graph.selectors.bucketKeysAtom);

  return { ...schemas, bound, graph: bound.graph, bucketKeys };
};

const ada: User = { id: 'u1', name: 'Ada' };

const createPostP1 = (): Post => ({
  id: 'p1',
  title: 'First',
  author: ada,
  comments: [{ id: 'c1', body: 'Hello' }]
});

describe('lockDefinition: on a schema alone', () => {
  test('a schema that is not locked takes any define', () => {
    const { comment, post } = createSchemas();

    post.define({ comments: [comment] });

    expect(Object.keys(post.definition)).toEqual(['author', 'comments']);
  });

  test('a locked schema takes a define that repeats its relations', () => {
    const { user, post } = createSchemas();
    post.lockDefinition();

    expect(() => post.define({ author: user })).not.toThrow();
    expect(Object.keys(post.definition)).toEqual(['author']);
  });

  test('a locked schema takes a repeated relation to itself', () => {
    const { user } = createSchemas();
    user.define(self => ({ friends: [self] }));
    user.lockDefinition();

    expect(() => user.define(self => ({ friends: [self] }))).not.toThrow();
  });

  test('a locked schema rejects an added relation and stays as it was', () => {
    const { comment, post } = createSchemas();
    post.lockDefinition();
    const before = post.definition;

    expect(() => post.define({ comments: [comment] })).toThrow(
      new TypeError(
        'Bucket "posts": its definition is locked, because entities were ' +
          'stored under it (added: "comments"). ' +
          'Define all relations before loading data.'
      )
    );
    expect(post.definition).toBe(before);
    expect(Object.keys(post.definition)).toEqual(['author']);
  });

  test('a rejected define leaves the schema locked', () => {
    const { comment, tag, post } = createSchemas();
    post.lockDefinition();

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
    // Asked again, and with another relation: rejected again.
    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
    expect(() => post.define({ tags: [tag] })).toThrow(TypeError);
    expect(Object.keys(post.definition)).toEqual(['author']);
  });

  test('a locked schema rejects a relation that leads somewhere else', () => {
    const { post } = createSchemas();
    const otherUser = schema<User>().entity('members');
    post.lockDefinition();

    expect(() => post.define({ author: otherUser })).toThrow(
      new TypeError(
        'Bucket "posts": its definition is locked, because entities were ' +
          'stored under it (changed: "author"). ' +
          'Define all relations before loading data.'
      )
    );
  });

  test('the message lists added and removed relations together', () => {
    type Team = { id: string; lead?: User; members?: User[] };
    const { user } = createSchemas();
    const team = schema<Team>().entity('teams', { members: [user] });
    team.lockDefinition();
    const single: { members: undefined; lead: typeof user } = {
      members: undefined,
      lead: user
    };

    expect(() => team.define(single)).toThrow(
      new TypeError(
        'Bucket "teams": its definition is locked, because entities were ' +
          'stored under it (added: "lead"; removed: "members"). ' +
          'Define all relations before loading data.'
      )
    );
  });

  test('a locked schema rejects a removed relation', () => {
    const { post } = createSchemas();
    post.lockDefinition();

    expect(() => post.define({ author: undefined })).toThrow(
      new TypeError(
        'Bucket "posts": its definition is locked, because entities were ' +
          'stored under it (removed: "author"). ' +
          'Define all relations before loading data.'
      )
    );
  });

  test('the message names every relation that would be added', () => {
    const { comment, tag, post } = createSchemas();
    post.lockDefinition();

    expect(() => post.define({ comments: [comment], tags: [tag] })).toThrow(
      new TypeError(
        'Bucket "posts": its definition is locked, because entities were ' +
          'stored under it (added: "comments", "tags"). ' +
          'Define all relations before loading data.'
      )
    );
  });
});

describe('a define and the adapter', () => {
  test('a define before the first write is allowed and used', () => {
    const { comment, post, bound, bucketKeys } = createSetup();

    post.define({ comments: [comment] });
    bound.ingest([createPostP1()]);

    expect(bucketKeys()).toEqual(['users', 'comments', 'posts']);
  });

  test('loading data locks the definitions of the buckets it writes', () => {
    const { comment, post, bound } = createSetup();
    bound.ingest([createPostP1()]);

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
  });

  test('crud.create locks the definition of its bucket as well', () => {
    const { comment, post, graph } = createSetup();
    graph.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'First' }
    });

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
  });

  test('after data was stored, a define that repeats the relations is allowed', () => {
    const { user, post, bound } = createSetup();
    bound.ingest([createPostP1()]);

    expect(() => post.define({ author: user })).not.toThrow();
  });

  test('a rejected define changes nothing, and every operation keeps working', () => {
    const { comment, post, bound, graph, bucketKeys } = createSetup();
    bound.ingest([createPostP1()]);
    const definitionBefore = post.definition;

    expect(() => post.define({ comments: [comment] })).toThrow(
      new TypeError(
        'Bucket "posts": its definition is locked, because entities were ' +
          'stored under it (added: "comments"). ' +
          'Define all relations before loading data.'
      )
    );

    expect(post.definition).toBe(definitionBefore);

    // A write to the entity that was stored before the define.
    expect(
      graph.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { title: 'Changed' }
      })
    ).toBe(true);
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'Changed',
      author: 'u1',
      comments: [{ id: 'c1', body: 'Hello' }]
    });

    // A new entity is stored in the same shape as the old one.
    bound.ingest([
      { id: 'p2', title: 'Second', comments: [{ id: 'c2', body: 'Again' }] }
    ]);
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p2' })).toEqual({
      id: 'p2',
      title: 'Second',
      comments: [{ id: 'c2', body: 'Again' }]
    });
    expect(bucketKeys()).toEqual(['users', 'posts']);

    // normalize and denormalize go on with the unchanged relations.
    const input = createPostP1();
    const { result, entities } = normalize(input, post);
    expect(denormalize(result, post, entities)).toEqual(input);
  });

  test('a bucket whose entities were all removed stays locked', () => {
    const { comment, post, bound, graph } = createSetup();
    bound.ingest([createPostP1()]);
    graph.crud.remove({ bucketKey: 'posts', id: 'p1' });

    expect(() => post.define({ comments: [comment] })).toThrow(TypeError);
  });

  test('a bucket that was not written to can still be defined', () => {
    const { user, bound, graph } = createSetup();
    // No author: nothing is written to `users`.
    bound.ingest([{ id: 'p1', title: 'First' }]);

    expect(() => user.define(self => ({ friends: [self] }))).not.toThrow();

    bound.ingest([
      {
        id: 'p2',
        title: 'Second',
        author: { id: 'u1', name: 'Ada', friends: [{ id: 'u2', name: 'Bob' }] }
      }
    ]);
    expect(graph.crud.read({ bucketKey: 'users', id: 'u1' })).toEqual({
      id: 'u1',
      name: 'Ada',
      friends: ['u2']
    });
  });
});
