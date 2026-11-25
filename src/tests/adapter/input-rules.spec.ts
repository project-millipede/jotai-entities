import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import type { GraphAdapterMutationEvent } from '../../adapter';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../shared/graph-schema';
import { createGraphSeedPayload } from '../shared/graph-seed';

/**
 * What the adapter accepts at its entry points. Input that breaks a rule is
 * not repaired and not ignored: the call throws a `TypeError`, and the store
 * is left exactly as it was.
 */

/**
 * TEST-ONLY. Hands any value to a parameter typed `string`, the way calling
 * code that TypeScript does not check (plain JavaScript, parsed JSON) can.
 */
const untyped = (value: unknown): string => {
  // @ts-expect-error On purpose: the tests pass what the types forbid.
  return value;
};

type SeededAdapter = {
  adapter: SeedGraphAdapter;
  events: GraphAdapterMutationEvent[];
  /** Everything a reader could see, to compare before and after a call. */
  snapshot: () => unknown;
};

const createSeededAdapter = (): SeededAdapter => {
  const events: GraphAdapterMutationEvent[] = [];
  const adapter = createSeedGraphAdapter(createStore(), {
    onMutation: event => {
      events.push(event);
    }
  });
  adapter.ingest.normalized(createGraphSeedPayload());
  events.length = 0;

  const snapshot = (): unknown => {
    const posts = adapter.query.bucket('posts');
    const users = adapter.query.bucket('users');

    return {
      postIds: posts.idList(),
      posts: posts.idList().map(id => posts.entityRecord(id)),
      p1Comments: posts.relationIdList('p1', 'comments'),
      userIds: users.idList(),
      result: adapter.query.result()
    };
  };

  return { adapter, events, snapshot };
};

type EntityCall = {
  name: string;
  run: (adapter: SeedGraphAdapter, bucketKey: string, id: string) => unknown;
};

/** Every entry point that takes a bucket key and the id of an entity. */
const entityCalls: EntityCall[] = [
  {
    name: 'crud.create',
    run: (adapter, bucketKey, id) =>
      adapter.crud.create({ bucketKey, id, entity: { title: 'x' } })
  },
  {
    name: 'crud.read',
    run: (adapter, bucketKey, id) => adapter.crud.read({ bucketKey, id })
  },
  {
    name: 'crud.update',
    run: (adapter, bucketKey, id) =>
      adapter.crud.update({ bucketKey, id, partial: { title: 'x' } })
  },
  {
    name: 'crud.upsert',
    run: (adapter, bucketKey, id) =>
      adapter.crud.upsert({ bucketKey, id, partial: { title: 'x' } })
  },
  {
    name: 'crud.remove',
    run: (adapter, bucketKey, id) => adapter.crud.remove({ bucketKey, id })
  },
  {
    name: 'relationOps.appendIds',
    run: (adapter, bucketKey, id) =>
      adapter.relationOps.appendIds({
        bucketKey,
        id,
        relationPath: 'comments',
        ids: ['c2']
      })
  },
  {
    name: 'relationOps.prependIds',
    run: (adapter, bucketKey, id) =>
      adapter.relationOps.prependIds({
        bucketKey,
        id,
        relationPath: 'comments',
        ids: ['c2']
      })
  },
  {
    name: 'relationOps.removeIds',
    run: (adapter, bucketKey, id) =>
      adapter.relationOps.removeIds({
        bucketKey,
        id,
        relationPath: 'comments',
        ids: ['c1']
      })
  },
  {
    name: 'relationOps.replaceIds',
    run: (adapter, bucketKey, id) =>
      adapter.relationOps.replaceIds({
        bucketKey,
        id,
        relationPath: 'comments',
        ids: []
      })
  }
];

describe('the id of an entity at the adapter entry points', () => {
  test.for(entityCalls)(
    '[$name] rejects an id that is not a string',
    ({ run }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();

      expect(() => run(adapter, 'posts', untyped(7))).toThrow(
        new TypeError('Entity "posts": the id must be a string, got number.')
      );

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );

  test.for(entityCalls)(
    '[$name] rejects the empty string as an id',
    ({ run }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();

      expect(() => run(adapter, 'posts', '')).toThrow(
        new TypeError('Entity "posts": the id must not be an empty string.')
      );

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );
});

type RejectedIds = {
  id: string;
  ids: readonly unknown[];
  message: string;
};

const rejectedIdLists: RejectedIds[] = [
  {
    id: 'a number',
    ids: ['c2', 7],
    message:
      'Entity "posts": the list "comments" must hold string ids, got number at index 1.'
  },
  {
    id: 'null',
    ids: [null],
    message:
      'Entity "posts": the list "comments" must hold string ids, got null at index 0.'
  },
  {
    id: 'the empty string',
    ids: ['c2', 'c3', ''],
    message:
      'Entity "posts": the list "comments" must hold string ids, got an empty string at index 2.'
  }
];

type RelationWrite = {
  name: string;
  run: (adapter: SeedGraphAdapter, ids: string[]) => boolean;
};

/** Every relation operation, each writing to the comments of posts/p1. */
const relationWrites: RelationWrite[] = [
  {
    name: 'appendIds',
    run: (adapter, ids) =>
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids
      })
  },
  {
    name: 'prependIds',
    run: (adapter, ids) =>
      adapter.relationOps.prependIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids
      })
  },
  {
    name: 'removeIds',
    run: (adapter, ids) =>
      adapter.relationOps.removeIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids
      })
  },
  {
    name: 'replaceIds',
    run: (adapter, ids) =>
      adapter.relationOps.replaceIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids
      })
  }
];

describe('the ids handed to a relation operation', () => {
  /** Hands a list of any values to `ids`, which is typed as strings. */
  const untypedIds = (values: readonly unknown[]): string[] =>
    values.map(untyped);

  for (const { name, run } of relationWrites) {
    test.for(rejectedIdLists)(
      `[${name}] rejects a list that holds $id`,
      ({ ids, message }) => {
        const { adapter, events, snapshot } = createSeededAdapter();
        const before = snapshot();

        expect(() => run(adapter, untypedIds(ids))).toThrow(
          new TypeError(message)
        );

        expect(snapshot()).toEqual(before);
        expect(events).toEqual([]);
      }
    );
  }

  test('a list of string ids is taken as before', () => {
    const { adapter } = createSeededAdapter();

    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids: ['c2', 'c2']
      })
    ).toBe(true);
    expect(adapter.query.bucket('posts').relationIdList('p1', 'comments')).toEqual(
      ['c1', 'c2']
    );
  });
});

describe('a bucket the schema does not describe', () => {
  const unknownBucket = new TypeError(
    'Bucket "drafts": the schema does not describe this bucket.'
  );

  test.for(entityCalls)('[$name] rejects it', ({ run }) => {
    const { adapter, events, snapshot } = createSeededAdapter();
    const before = snapshot();

    expect(() => run(adapter, 'drafts', 'd1')).toThrow(unknownBucket);

    expect(snapshot()).toEqual(before);
    expect(adapter.query.bucket('drafts').idList()).toEqual([]);
    expect(events).toEqual([]);
  });

  test('[ingest.normalized] rejects it and stores nothing of the payload', () => {
    const { adapter, events, snapshot } = createSeededAdapter();
    const before = snapshot();

    expect(() =>
      adapter.ingest.normalized({
        entities: {
          // A described bucket first: it must not be stored either.
          posts: { p9: { id: 'p9', title: 'Post 9', comments: [] } },
          drafts: { d1: { id: 'd1', title: 'Draft 1' } }
        },
        result: 'p9'
      })
    ).toThrow(unknownBucket);

    expect(snapshot()).toEqual(before);
    expect(adapter.query.bucket('drafts').idList()).toEqual([]);
    expect(events).toEqual([]);
  });

  test('the bucket is checked before the id', () => {
    const { adapter } = createSeededAdapter();

    expect(() =>
      adapter.crud.read({ bucketKey: 'drafts', id: untyped(7) })
    ).toThrow(unknownBucket);
  });

  test('a bucket that is only reached through another schema is described', () => {
    const { adapter } = createSeededAdapter();

    // `comments` is not a root of the seed schema; `posts` refers to it.
    expect(
      adapter.crud.create({
        bucketKey: 'comments',
        id: 'c9',
        entity: { body: 'ninth' }
      })
    ).toBe(true);
    expect(adapter.crud.read({ bucketKey: 'comments', id: 'c9' })).toEqual({
      id: 'c9',
      body: 'ninth'
    });
  });

  test('a described bucket may be empty', () => {
    const adapter = createSeedGraphAdapter(createStore());

    expect(adapter.crud.read({ bucketKey: 'users', id: 'u1' })).toBeUndefined();
    expect(() =>
      adapter.ingest.normalized({ entities: { users: {} }, result: undefined })
    ).not.toThrow();
  });
});

type RejectedEntity = {
  id: string;
  /** The key the entity sits under in the `posts` bucket of the payload. */
  key: string;
  entity: Record<string, unknown>;
  message: string;
};

const rejectedPayloadEntities: RejectedEntity[] = [
  {
    id: 'an id that is a number',
    key: '7',
    entity: { id: 7, title: 'Post 7', comments: [] },
    message: 'Entity "posts": the id must be a string, got number.'
  },
  {
    id: 'no id',
    key: 'p9',
    entity: { title: 'Post 9', comments: [] },
    message: 'Entity "posts": the id must be a string, got undefined.'
  },
  {
    id: 'an id that differs from its key',
    key: 'p9',
    entity: { id: 'p8', title: 'Post 9', comments: [] },
    message: 'Entity "posts": the id "p8" does not match its key "p9".'
  },
  {
    id: 'the empty string as key and id',
    key: '',
    entity: { id: '', title: 'Post', comments: [] },
    message: 'Entity "posts": the id must not be an empty string.'
  },
  {
    id: 'a declared list that holds a number',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: ['c1', 7] },
    message:
      'Entity "posts": the list "comments" must hold string ids, got number at index 1.'
  },
  {
    id: 'a declared list that holds the empty string',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: [''] },
    message:
      'Entity "posts": the list "comments" must hold string ids, got an empty string at index 0.'
  },
  {
    id: 'a declared list that is a single id',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: 'c1' },
    message:
      'Entity "posts": the list "comments" must be a list of string ids, got string.'
  },
  {
    id: 'a declared list that is an object',
    key: 'p9',
    entity: { id: 'p9', title: 'Post 9', comments: { add: ['c1'] } },
    message:
      'Entity "posts": the list "comments" must be a list of string ids, got object.'
  }
];

describe('the entities of an ingested payload', () => {
  test.for(rejectedPayloadEntities)(
    'rejects $id and stores nothing of the payload',
    ({ key, entity, message }) => {
      const { adapter, events, snapshot } = createSeededAdapter();
      const before = snapshot();

      expect(() =>
        adapter.ingest.normalized({
          entities: {
            // Valid entities before the faulty one: not stored either.
            users: { u9: { id: 'u9', name: 'Grace' } },
            posts: {
              p8: { id: 'p8', title: 'Post 8', comments: [] },
              [key]: entity
            }
          },
          result: 'p8'
        })
      ).toThrow(new TypeError(message));

      expect(snapshot()).toEqual(before);
      expect(events).toEqual([]);
    }
  );

  test('a declared list that is missing or null means "no list"', () => {
    const { adapter } = createSeededAdapter();

    adapter.ingest.normalized({
      entities: {
        posts: {
          p8: { id: 'p8', title: 'Post 8' },
          p9: { id: 'p9', title: 'Post 9', comments: null }
        }
      },
      result: undefined
    });

    const posts = adapter.query.bucket('posts');
    expect(posts.entityRecord('p8')).toEqual({ id: 'p8', title: 'Post 8' });
    expect(posts.entityRecord('p9')).toEqual({
      id: 'p9',
      title: 'Post 9',
      comments: null
    });
    expect(posts.relationIdList('p8', 'comments')).toEqual([]);
    expect(posts.relationIdList('p9', 'comments')).toEqual([]);
  });

  test('a field the schema does not declare as a list may hold anything', () => {
    const { adapter } = createSeededAdapter();

    adapter.ingest.normalized({
      entities: {
        posts: {
          p9: { id: 'p9', title: 'Post 9', comments: [], tags: [1, 'a', 'a', null] }
        }
      },
      result: undefined
    });

    expect(adapter.query.bucket('posts').entityRecord('p9')).toEqual({
      id: 'p9',
      title: 'Post 9',
      comments: [],
      tags: [1, 'a', 'a', null]
    });
  });
});

type RejectedPartial = {
  id: string;
  partial: Record<string, unknown>;
  message: string;
};

const rejectedPartials: RejectedPartial[] = [
  {
    id: 'a declared list that holds a number',
    partial: { comments: ['c1', 7] },
    message:
      'Entity "posts": the list "comments" must hold string ids, got number at index 1.'
  },
  {
    id: 'a declared list that is a single id',
    partial: { comments: 'c1' },
    message:
      'Entity "posts": the list "comments" must be a list of string ids, got string.'
  }
];

type PartialWrite = {
  name: string;
  /** The id of the post the write targets. */
  postId: string;
  run: (
    adapter: SeedGraphAdapter,
    postId: string,
    partial: Record<string, unknown>
  ) => unknown;
};

/** Every CRUD write that takes a record, for a stored and for a new post. */
const partialWrites: PartialWrite[] = [
  {
    name: 'crud.create of a new entity',
    postId: 'p9',
    run: (adapter, id, entity) =>
      adapter.crud.create({ bucketKey: 'posts', id, entity })
  },
  {
    name: 'crud.update of a stored entity',
    postId: 'p1',
    run: (adapter, id, partial) =>
      adapter.crud.update({ bucketKey: 'posts', id, partial })
  },
  {
    name: 'crud.upsert of a stored entity',
    postId: 'p1',
    run: (adapter, id, partial) =>
      adapter.crud.upsert({ bucketKey: 'posts', id, partial })
  },
  {
    name: 'crud.upsert of a new entity',
    postId: 'p9',
    run: (adapter, id, partial) =>
      adapter.crud.upsert({ bucketKey: 'posts', id, partial })
  }
];

describe('the record handed to a CRUD write', () => {
  for (const { name, postId, run } of partialWrites) {
    test.for(rejectedPartials)(
      `[${name}] rejects $id`,
      ({ partial, message }) => {
        const { adapter, events, snapshot } = createSeededAdapter();
        const before = snapshot();

        expect(() => run(adapter, postId, partial)).toThrow(
          new TypeError(message)
        );

        // Nothing is left behind, not even an empty new entity.
        expect(snapshot()).toEqual(before);
        expect(events).toEqual([]);
      }
    );
  }

  test('null on a declared list is stored and means "no list"', () => {
    const { adapter } = createSeededAdapter();

    expect(
      adapter.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { comments: null }
      })
    ).toBe(true);

    const posts = adapter.query.bucket('posts');
    expect(posts.entityRecord('p1')).toEqual({
      id: 'p1',
      title: 'Post 1',
      comments: null
    });
    expect(posts.relationIdList('p1', 'comments')).toEqual([]);
  });
});
