import { describe, expect, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';

/**
 * Where the data atoms live: inside the store, and nowhere else.
 *
 * 1. One root atom holds a map from bucket key to that bucket's atom.
 * 2. A bucket's atom holds a map from id to the atoms of that entity.
 * 3. Adding or removing an entity replaces the bucket's map; changing an
 *    entity touches only that entity's own atoms.
 *
 * Nothing outside the store keeps a data atom, so an entity that is removed
 * and held by nobody can be given up, and a write of many entities replaces
 * a bucket's map once.
 */

type Counter = { notifications: number };

const count = (adapter: SeedGraphAdapter, watched: Atom<unknown>): Counter => {
  const counter: Counter = { notifications: 0 };
  adapter.store.sub(watched, () => {
    counter.notifications += 1;
  });

  return counter;
};

describe('a write of many entities', () => {
  test('an ingest of several new entities changes a bucket once', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { selectors } = adapter;
    const order = count(adapter, selectors.orderAtom('posts'));
    const size = count(adapter, selectors.sizeAtom('posts'));
    const bucketKeys = count(adapter, selectors.bucketKeysAtom);

    adapter.ingestPayload({
      entities: {
        posts: {
          p1: { id: 'p1', title: 'Post 1', comments: [] },
          p2: { id: 'p2', title: 'Post 2', comments: [] },
          p3: { id: 'p3', title: 'Post 3', comments: [] }
        }
      },
      result: undefined
    });

    expect(adapter.store.get(selectors.orderAtom('posts'))).toEqual([
      'p1',
      'p2',
      'p3'
    ]);
    // One change of the bucket, not one per entity.
    expect(order.notifications).toBe(1);
    expect(size.notifications).toBe(1);
    expect(bucketKeys.notifications).toBe(1);
  });

  test('an ingest that only updates entities leaves the bucket as it is', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const { selectors } = adapter;
    const orderBefore = adapter.store.get(selectors.orderAtom('posts'));
    const order = count(adapter, selectors.orderAtom('posts'));
    const size = count(adapter, selectors.sizeAtom('posts'));

    adapter.ingestPayload({
      entities: {
        posts: {
          p1: { id: 'p1', title: 'Post 1 updated' },
          p2: { id: 'p2', title: 'Post 2 updated' }
        }
      },
      result: undefined
    });

    expect(order.notifications).toBe(0);
    expect(size.notifications).toBe(0);
    expect(adapter.store.get(selectors.orderAtom('posts'))).toBe(orderBefore);
  });
});

describe('adding and removing an entity', () => {
  test('an add notifies the bucket and the new entity, and no other entity', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const { selectors } = adapter;
    const order = count(adapter, selectors.orderAtom('posts'));
    const p1 = count(adapter, selectors.entityAtom('posts', 'p1'));
    const p1Fields = count(adapter, selectors.entityFieldsAtom('posts', 'p1'));
    const p1Comments = count(
      adapter,
      selectors.relationIdListAtom('posts', 'p1', 'comments')
    );
    const p1Paths = count(adapter, selectors.relationPathListAtom('posts', 'p1'));
    // A reader that waits for an entity that does not exist yet.
    const p9 = count(adapter, selectors.entityAtom('posts', 'p9'));
    const usersOrder = count(adapter, selectors.orderAtom('users'));

    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p9',
      entity: { title: 'Post 9', comments: [] }
    });

    expect(order.notifications).toBe(1);
    expect(p9.notifications).toBe(1);
    expect(p1.notifications).toBe(0);
    expect(p1Fields.notifications).toBe(0);
    expect(p1Comments.notifications).toBe(0);
    expect(p1Paths.notifications).toBe(0);
    expect(usersOrder.notifications).toBe(0);
  });

  test('a bucket that appears does not disturb the readers of another bucket', () => {
    const adapter = createSeedGraphAdapter(createStore());
    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1', comments: [] }
    });
    const { selectors } = adapter;
    const postsOrderBefore = adapter.store.get(selectors.orderAtom('posts'));
    const postsOrder = count(adapter, selectors.orderAtom('posts'));
    const postsSize = count(adapter, selectors.sizeAtom('posts'));
    const p1 = count(adapter, selectors.entityAtom('posts', 'p1'));

    // `users` holds no entity so far: this creates the bucket.
    adapter.crud.create({
      bucketKey: 'users',
      id: 'u1',
      entity: { name: 'Ada' }
    });

    expect(postsOrder.notifications).toBe(0);
    expect(postsSize.notifications).toBe(0);
    expect(p1.notifications).toBe(0);
    expect(adapter.store.get(selectors.orderAtom('posts'))).toBe(
      postsOrderBefore
    );
  });

  test('a reader that stays subscribed sees an entity go and come back', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const p1Atom = adapter.selectors.entityAtom('posts', 'p1');
    const seen: unknown[] = [];
    adapter.store.sub(p1Atom, () => {
      seen.push(adapter.store.get(p1Atom));
    });

    adapter.crud.remove({ bucketKey: 'posts', id: 'p1' });
    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1 again', comments: ['c2'] }
    });

    expect(seen).toEqual([
      undefined,
      { id: 'p1', title: 'Post 1 again', comments: ['c2'] }
    ]);
    // It comes back at the end of its bucket's order.
    expect(adapter.store.get(adapter.selectors.orderAtom('posts'))).toEqual([
      'p2',
      'p1'
    ]);
  });
});
