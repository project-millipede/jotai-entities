import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import {
  createSeedGraphAdapter,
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
  adapter.ingestPayload({
    entities: { posts: { p1: post } },
    result: 'p1'
  });

  return adapter;
};

const ingestPost = (adapter: SeedGraphAdapter, post: PostRecord): void => {
  adapter.ingestPayload({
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
