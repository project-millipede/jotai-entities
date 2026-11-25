import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { normalize, type SchemaNode } from '../../normalizer';
import { isRecord } from '../../utils/guards';
import {
  createSeedGraphAdapter,
  createSeedSchemas,
  type SeedGraphAdapter
} from '../shared/graph-schema';

/**
 * One rule for an entity that arrives again, whichever way it arrives:
 * merge, and the later value wins.
 *
 * 1. A field the later copy holds replaces the stored value, a list of ids
 *    included.
 * 2. A field the later copy leaves out is kept.
 *
 * `normalize` applies it to copies inside one input, `ingest` and `crud` to a
 * copy that meets the stored entity.
 */

type PostRecord = Record<string, unknown>;

/** A fresh adapter that holds `posts/p1` as given. */
const createAdapterWithPost = (post: PostRecord): SeedGraphAdapter => {
  const adapter = createSeedGraphAdapter(createStore());
  adapter.ingest.normalized({
    entities: { posts: { p1: post } },
    result: 'p1'
  });

  return adapter;
};

const ingestPost = (adapter: SeedGraphAdapter, post: PostRecord): void => {
  adapter.ingest.normalized({
    entities: { posts: { p1: post } },
    result: 'p1'
  });
};

const readPost = (adapter: SeedGraphAdapter): unknown =>
  adapter.query.bucket('posts').entityRecord('p1');

const readComments = (adapter: SeedGraphAdapter): string[] =>
  adapter.query.bucket('posts').relationIdList('p1', 'comments');

describe('ingest merges into the stored entity', () => {
  test('a field the payload leaves out is kept', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1']
    });

    ingestPost(adapter, { id: 'p1', views: 7 });

    expect(readPost(adapter)).toEqual({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1'],
      views: 7
    });
  });

  test('a list the payload leaves out stays a list of the entity', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1', 'c2']
    });

    ingestPost(adapter, { id: 'p1', title: 'Post 1 edited' });

    expect(readComments(adapter)).toEqual(['c1', 'c2']);
    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids: ['c3']
      })
    ).toBe(true);
    expect(readComments(adapter)).toEqual(['c1', 'c2', 'c3']);
  });

  test('a list in the payload replaces the stored list', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1', 'c2']
    });

    ingestPost(adapter, { id: 'p1', comments: ['c3'] });

    // Not the union ['c1', 'c2', 'c3']: the payload states the whole list.
    expect(readPost(adapter)).toEqual({
      id: 'p1',
      title: 'Post 1',
      comments: ['c3']
    });
    expect(readComments(adapter)).toEqual(['c3']);
  });

  test('null in the payload is stored, undefined changes nothing', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      subtitle: 'Sub',
      comments: ['c1']
    });

    ingestPost(adapter, { id: 'p1', title: undefined, subtitle: null });

    expect(readPost(adapter)).toEqual({
      id: 'p1',
      title: 'Post 1',
      subtitle: null,
      comments: ['c1']
    });
  });

  test('a plain nested object is merged field by field', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      meta: { likes: 3, flagged: false },
      comments: []
    });

    ingestPost(adapter, { id: 'p1', meta: { likes: 4 } });

    expect(readPost(adapter)).toEqual({
      id: 'p1',
      title: 'Post 1',
      meta: { likes: 4, flagged: false },
      comments: []
    });
  });

  test('a partial payload that changes nothing notifies nobody', () => {
    const adapter = createAdapterWithPost({
      id: 'p1',
      title: 'Post 1',
      comments: ['c1']
    });
    const entityAtom = adapter.selectors.entityAtom('posts', 'p1');
    const commentsAtom = adapter.selectors.relationIdListAtom(
      'posts',
      'p1',
      'comments'
    );
    const entityBefore = adapter.store.get(entityAtom);
    const commentsBefore = adapter.store.get(commentsAtom);

    let notifications = 0;
    const unsubscribeEntity = adapter.store.sub(entityAtom, () => {
      notifications += 1;
    });
    const unsubscribeComments = adapter.store.sub(commentsAtom, () => {
      notifications += 1;
    });

    ingestPost(adapter, { id: 'p1', title: 'Post 1' });
    ingestPost(adapter, { id: 'p1', comments: ['c1'] });

    expect(notifications).toBe(0);
    expect(adapter.store.get(entityAtom)).toBe(entityBefore);
    expect(adapter.store.get(commentsAtom)).toBe(commentsBefore);

    unsubscribeEntity();
    unsubscribeComments();
  });
});

type SameResultScenario = {
  id: string;
  first: PostRecord;
  second: PostRecord;
  expected: PostRecord;
};

const sameResultScenarios: SameResultScenario[] = [
  {
    id: 'the second copy is partial',
    first: { id: 'p1', title: 'Post 1', comments: [{ id: 'c1', body: 'a' }] },
    second: { id: 'p1', title: 'Post 1 edited' },
    expected: { id: 'p1', title: 'Post 1 edited', comments: ['c1'] }
  },
  {
    id: 'the second copy states another list',
    first: { id: 'p1', title: 'Post 1', comments: [{ id: 'c1', body: 'a' }] },
    second: { id: 'p1', comments: [{ id: 'c2', body: 'b' }] },
    expected: { id: 'p1', title: 'Post 1', comments: ['c2'] }
  },
  {
    id: 'the second copy states an empty list',
    first: { id: 'p1', title: 'Post 1', comments: [{ id: 'c1', body: 'a' }] },
    second: { id: 'p1', comments: [] },
    expected: { id: 'p1', title: 'Post 1', comments: [] }
  },
  {
    id: 'the second copy adds a field and sets one to null',
    first: { id: 'p1', title: 'Post 1', comments: [] },
    second: { id: 'p1', title: null, views: 7 },
    expected: { id: 'p1', title: null, comments: [], views: 7 }
  }
];

describe('the same entity sent twice gives the same result on every way in', () => {
  /**
   * Normalizes nested copies of `posts/p1` with the seed schema and returns
   * the one normalized record. The schema goes through a `SchemaNode`
   * parameter so that partial posts compile.
   */
  const normalizedPost = (copies: PostRecord[]): PostRecord => {
    const { post } = createSeedSchemas();
    const normalizeWith = (wide: SchemaNode) => normalize(copies, wide);
    const { entities } = normalizeWith([post]);
    const { posts: postBucket = {} } = entities;
    const { p1 } = postBucket;

    if (!isRecord(p1)) {
      throw new Error('Expected a normalized post.');
    }

    return p1;
  };

  test.for(sameResultScenarios)(
    '[$id] through normalize',
    ({ first, second, expected }) => {
      expect(normalizedPost([first, second])).toEqual(expected);
    }
  );

  test.for(sameResultScenarios)(
    '[$id] through ingest',
    ({ first, second, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());

      ingestPost(adapter, normalizedPost([first]));
      ingestPost(adapter, normalizedPost([second]));

      expect(readPost(adapter)).toEqual(expected);
    }
  );

  test.for(sameResultScenarios)(
    '[$id] through crud.upsert',
    ({ first, second, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());

      for (const copy of [first, second]) {
        adapter.crud.upsert({
          bucketKey: 'posts',
          id: 'p1',
          partial: normalizedPost([copy])
        });
      }

      expect(readPost(adapter)).toEqual(expected);
    }
  );
});
