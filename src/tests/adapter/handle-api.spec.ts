import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';

import { createGraphAdapter } from '../../adapter';

describe('graph adapter handle API', () => {
  test('createGraphAdapter returns stable handle sections', () => {
    const adapter = createGraphAdapter(createStore());

    expect(typeof adapter.ingest.normalized).toBe('function');
    expect(typeof adapter.query.bucket).toBe('function');
    expect(typeof adapter.query.bucket('posts').entityRecord).toBe('function');
    expect(typeof adapter.query.bucket('posts').relationIdList).toBe('function');
    expect(typeof adapter.query.bucket('posts').idList).toBe('function');
    expect(typeof adapter.query.result).toBe('function');
    expect(typeof adapter.relationOps.appendIds).toBe('function');
    expect(typeof adapter.relationOps.prependIds).toBe('function');
    expect(typeof adapter.relationOps.removeIds).toBe('function');
    expect(typeof adapter.relationOps.replaceIds).toBe('function');
    expect(typeof adapter.selectors.entityAtom).toBe('function');
    expect(typeof adapter.crud.upsert).toBe('function');
    expect(typeof adapter.debug.verifyEntityAtoms).toBe('function');
  });

  test('createGraphAdapter supports explicit bucket typing', () => {
    const adapter = createGraphAdapter<{
      posts: { id: string; title: string };
    }>(createStore());
    adapter.ingest.normalized({
      entities: {
        posts: {
          p1: { id: 'p1', title: 'Post 1' }
        }
      },
      result: 'p1'
    });

    expect(adapter.query.bucket('posts').entityRecord('p1')?.title).toBe('Post 1');
  });

  test('relationOps no-op on missing target and return execution status', () => {
    const adapter = createGraphAdapter<{
      posts: { id: string; title: string; comments: string[] };
    }>(createStore());

    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'missing',
        relationPath: 'comments',
        ids: ['c2']
      })
    ).toBe(false);

    expect(adapter.query.bucket('posts').entityRecord('missing')).toBeUndefined();

    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1', comments: ['c1'] }
    });

    expect(
      adapter.relationOps.appendIds({
        bucketKey: 'posts',
        id: 'p1',
        relationPath: 'comments',
        ids: ['c2']
      })
    ).toBe(true);

    expect(
      adapter.query.bucket('posts').relationIdList('p1', 'comments')
    ).toEqual(['c1', 'c2']);
  });
});
