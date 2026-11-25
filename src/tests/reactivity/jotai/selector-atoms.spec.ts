import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createSeedGraphAdapter } from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';

/**
 * What the selector atoms promise a reader:
 *
 * 1. An atom follows its slice from the first read on, also when the slice
 *    does not exist yet at that moment.
 * 2. An atom notifies only when its own slice changed.
 * 3. The same slice always gives the same atom, and two different slices
 *    never share one.
 */

describe('sizeAtom', () => {
  test('follows a bucket that appears after the first read', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const sizeAtom = adapter.selectors.sizeAtom('posts');

    // Read before any post exists.
    expect(adapter.store.get(sizeAtom)).toBe(0);

    seedGraph(adapter);

    expect(adapter.store.get(sizeAtom)).toBe(2);
  });

  test('notifies a reader that subscribed before the bucket existed', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const sizeAtom = adapter.selectors.sizeAtom('posts');

    let notifications = 0;
    const unsubscribe = adapter.store.sub(sizeAtom, () => {
      notifications += 1;
    });

    // The first post creates the bucket: the size goes from 0 to 1.
    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1', comments: [] }
    });

    expect(adapter.store.get(sizeAtom)).toBe(1);
    expect(notifications).toBe(1);

    unsubscribe();
  });

  test('goes back to 0 when the bucket empties and follows it when it returns', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const sizeAtom = adapter.selectors.sizeAtom('users');
    seedGraph(adapter);

    expect(adapter.store.get(sizeAtom)).toBe(1);

    adapter.crud.remove({ bucketKey: 'users', id: 'u1' });
    expect(adapter.store.get(sizeAtom)).toBe(0);

    adapter.crud.create({
      bucketKey: 'users',
      id: 'u2',
      entity: { name: 'Grace' }
    });
    expect(adapter.store.get(sizeAtom)).toBe(1);
  });
});

describe('relationPathListAtom', () => {
  /** A seeded adapter and a counter on the path list of posts/p1. */
  const createSubscribedAdapter = () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    const pathListAtom = adapter.selectors.relationPathListAtom('posts', 'p1');
    const counter = { notifications: 0 };
    const unsubscribe = adapter.store.sub(pathListAtom, () => {
      counter.notifications += 1;
    });

    return { adapter, pathListAtom, counter, unsubscribe };
  };

  test('a change of a plain field leaves it silent, with the same array', () => {
    const { adapter, pathListAtom, counter, unsubscribe } =
      createSubscribedAdapter();
    const pathsBefore = adapter.store.get(pathListAtom);

    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });

    expect(pathsBefore).toEqual(['comments']);
    expect(counter.notifications).toBe(0);
    expect(adapter.store.get(pathListAtom)).toBe(pathsBefore);

    unsubscribe();
  });

  test('a change of ids in a list leaves it silent, with the same array', () => {
    const { adapter, pathListAtom, counter, unsubscribe } =
      createSubscribedAdapter();
    const pathsBefore = adapter.store.get(pathListAtom);

    adapter.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c2']
    });

    expect(counter.notifications).toBe(0);
    expect(adapter.store.get(pathListAtom)).toBe(pathsBefore);

    unsubscribe();
  });

  test('a list that stops being a list is reported once', () => {
    const { adapter, pathListAtom, counter, unsubscribe } =
      createSubscribedAdapter();

    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { comments: null }
    });

    expect(adapter.store.get(pathListAtom)).toEqual([]);
    expect(counter.notifications).toBe(1);

    unsubscribe();
  });

  test('removing the entity is reported once, and so is its return', () => {
    const { adapter, pathListAtom, counter, unsubscribe } =
      createSubscribedAdapter();

    adapter.crud.remove({ bucketKey: 'posts', id: 'p1' });

    expect(adapter.store.get(pathListAtom)).toEqual([]);
    expect(counter.notifications).toBe(1);

    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1 again', comments: ['c1'] }
    });

    expect(adapter.store.get(pathListAtom)).toEqual(['comments']);
    expect(counter.notifications).toBe(2);

    unsubscribe();
  });
});

describe('atom identity', () => {
  test('the same slice gives the same atom, for every selector', () => {
    const { selectors } = createSeedGraphAdapter(createStore());

    expect(selectors.orderAtom('posts')).toBe(selectors.orderAtom('posts'));
    expect(selectors.sizeAtom('posts')).toBe(selectors.sizeAtom('posts'));
    expect(selectors.entityAtom('posts', 'p1')).toBe(
      selectors.entityAtom('posts', 'p1')
    );
    expect(selectors.relationPathListAtom('posts', 'p1')).toBe(
      selectors.relationPathListAtom('posts', 'p1')
    );
    expect(selectors.relationIdListAtom('posts', 'p1', 'comments')).toBe(
      selectors.relationIdListAtom('posts', 'p1', 'comments')
    );
  });

  test('different slices give different atoms, for every selector', () => {
    const { selectors } = createSeedGraphAdapter(createStore());

    expect(selectors.orderAtom('posts')).not.toBe(selectors.orderAtom('users'));
    expect(selectors.sizeAtom('posts')).not.toBe(selectors.sizeAtom('users'));
    expect(selectors.entityAtom('posts', 'p1')).not.toBe(
      selectors.entityAtom('posts', 'p2')
    );
    expect(selectors.entityAtom('posts', 'p1')).not.toBe(
      selectors.entityAtom('users', 'p1')
    );
    expect(selectors.relationPathListAtom('posts', 'p1')).not.toBe(
      selectors.relationPathListAtom('posts', 'p2')
    );
    expect(selectors.relationIdListAtom('posts', 'p1', 'comments')).not.toBe(
      selectors.relationIdListAtom('posts', 'p1', 'votes')
    );
    expect(selectors.relationIdListAtom('posts', 'p1', 'comments')).not.toBe(
      selectors.relationIdListAtom('posts', 'p2', 'comments')
    );
  });

  test('an atom stays the same atom across writes, removal and return', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const before = adapter.selectors.entityAtom('posts', 'p1');

    seedGraph(adapter);
    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });
    adapter.crud.remove({ bucketKey: 'posts', id: 'p1' });
    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Post 1 again', comments: [] }
    });

    expect(adapter.selectors.entityAtom('posts', 'p1')).toBe(before);
    expect(adapter.store.get(before)).toEqual({
      id: 'p1',
      title: 'Post 1 again',
      comments: []
    });
  });

  /**
   * Bucket keys, ids and paths may contain any characters, a separator
   * included. Slices whose parts merely read the same when written one after
   * the other are still different slices.
   */
  type LookalikeScenario = {
    id: string;
    first: readonly [bucketKey: string, id: string, relationPath: string];
    second: readonly [bucketKey: string, id: string, relationPath: string];
  };

  const lookalikes: LookalikeScenario[] = [
    {
      id: 'the separator moves between bucket and id',
      first: ['a::b', 'c', 'x'],
      second: ['a', 'b::c', 'x']
    },
    {
      id: 'the separator moves between id and path',
      first: ['a', 'b::c', 'x'],
      second: ['a', 'b', 'c::x']
    },
    {
      id: 'a single colon moves between bucket and id',
      first: ['a:b', 'c', 'x'],
      second: ['a', 'b:c', 'x']
    }
  ];

  test.for(lookalikes)('[$id] gives different atoms', ({ first, second }) => {
    const { selectors } = createSeedGraphAdapter(createStore());
    const [firstBucket, firstId, firstPath] = first;
    const [secondBucket, secondId, secondPath] = second;

    expect(selectors.entityAtom(firstBucket, firstId)).not.toBe(
      selectors.entityAtom(secondBucket, secondId)
    );
    expect(selectors.relationPathListAtom(firstBucket, firstId)).not.toBe(
      selectors.relationPathListAtom(secondBucket, secondId)
    );
    expect(
      selectors.relationIdListAtom(firstBucket, firstId, firstPath)
    ).not.toBe(selectors.relationIdListAtom(secondBucket, secondId, secondPath));
  });
});
