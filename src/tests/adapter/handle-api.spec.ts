import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';

import { createSeedGraphAdapter } from '../shared/graph-schema';

describe('graph adapter handle API', () => {
  test('the adapter handle has its stable sections', () => {
    const adapter = createSeedGraphAdapter(createStore());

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

  test('relationOps no-op on missing target and return execution status', () => {
    const adapter = createSeedGraphAdapter(createStore());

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
