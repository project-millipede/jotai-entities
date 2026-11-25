import { describe, expect, test } from 'vitest';
import { atom, createStore } from 'jotai/vanilla';
import { createAdapterRegistry } from '../../../adapter/common/atom-graph-registry';
import { createJotaiGraphStore } from '../../../adapter/common/jotai-graph-store';
import {
  createAtomCache,
  getOrCreateCachedAtom
} from '../../../adapter/core/cache';
import { createGraphSelectors } from '../../../adapter/core/selectors';
import {
  collectGarbage,
  nextTask,
  runGarbageCollector
} from '../../shared/garbage-collector';
import { createSeedGraphAdapter } from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';

/**
 * What the adapter keeps in memory for its selector atoms.
 *
 * 1. A selector atom is remembered so that the same slice gives the same
 *    atom. It is remembered weakly: an atom that nobody holds any more is
 *    given up, and with it the last value it computed.
 * 2. An atom that somebody holds (a variable, a mounted reader, another
 *    atom) is never given up, so its identity is stable for as long as it
 *    matters.
 * 3. Giving an atom up can never show stale data. Asking again creates a
 *    new atom that reads the store like the first one did.
 *
 * These tests run the garbage collector for real (see `collectGarbage`).
 */

describe('the memory of the selector atoms', () => {
  test('a selector atom that nobody holds is given up', async () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    // Read once, and keep nothing but a weak reference to the atom.
    const weakAtom = new WeakRef(adapter.selectors.entityAtom('posts', 'p1'));
    adapter.store.get(adapter.selectors.entityAtom('posts', 'p1'));

    await collectGarbage();

    expect(weakAtom.deref()).toBeUndefined();
    // Asking again works as before.
    expect(
      adapter.store.get(adapter.selectors.entityAtom('posts', 'p1'))
    ).toEqual({ id: 'p1', title: 'Post 1', comments: ['c1'] });
  });

  test('a selector atom that is held stays the same atom', async () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const held = adapter.selectors.entityAtom('posts', 'p1');

    await collectGarbage();

    expect(adapter.selectors.entityAtom('posts', 'p1')).toBe(held);
  });

  test('a selector atom with a subscriber stays the same atom, although the caller dropped it', async () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    const weakAtom = new WeakRef(adapter.selectors.entityAtom('posts', 'p1'));
    let notifications = 0;
    const unsubscribe = adapter.store.sub(
      adapter.selectors.entityAtom('posts', 'p1'),
      () => {
        notifications += 1;
      }
    );

    await collectGarbage();

    // The store holds the atom for its subscriber.
    expect(weakAtom.deref()).toBeDefined();
    expect(adapter.selectors.entityAtom('posts', 'p1')).toBe(weakAtom.deref());

    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });
    expect(notifications).toBe(1);

    unsubscribe();
  });

  test('the selector atoms an atom is built on stay as long as it is held', async () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const held = adapter.selectors.relationIdListAtom('posts', 'p1', 'comments');

    await collectGarbage();

    // Still wired to the store: a later write reaches it.
    adapter.relationOps.appendIds({
      bucketKey: 'posts',
      id: 'p1',
      relationPath: 'comments',
      ids: ['c2']
    });
    expect(adapter.store.get(held)).toEqual(['c1', 'c2']);
  });
});

describe('the memory of a dropped list (internal)', () => {
  test('the ids of a list the entity no longer has are given up', async () => {
    const store = createStore();
    const graphStore = createJotaiGraphStore(store, createAdapterRegistry());

    const writeWithList = (): WeakRef<object> => {
      const ids = ['c1', 'c2'];
      graphStore.writeEntities('posts', [
        { id: 'p1', fields: { id: 'p1' }, lists: new Map([['comments', ids]]) }
      ]);

      return new WeakRef(ids);
    };

    const weakIds = writeWithList();

    // The same entity, now without the list.
    graphStore.writeEntities('posts', [
      { id: 'p1', fields: { id: 'p1' }, lists: new Map() }
    ]);
    await collectGarbage();

    expect(graphStore.readEntityLists('posts', 'p1')).toEqual(new Map());
    expect(weakIds.deref()).toBeUndefined();
  });
});

/**
 * INTERNAL: reaches below the public API on purpose, to hand in a record
 * whose lifetime the test can follow.
 */
/**
 * INTERNAL: the cache that remembers the selector atoms, on its own.
 */
describe('the atom cache (internal)', () => {
  test('it drops the entry of an atom that was given up, and the levels that led to it', async () => {
    const cache = createAtomCache<number>();
    const held = getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(1));
    getOrCreateCachedAtom(cache, ['posts', 'p2'], () => atom(2));
    getOrCreateCachedAtom(cache, ['users', 'u1'], () => atom(3));

    await collectGarbage();
    // One more task for the callbacks of the last collection.
    await nextTask();

    // Only the path of the atom that is held is left.
    expect([...cache.root.children.keys()]).toEqual(['posts']);
    expect([...(cache.root.children.get('posts')?.children.keys() ?? [])]).toEqual(
      ['p1']
    );
    expect(getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(9))).toBe(
      held
    );
  });

  test('it keeps the entry of an atom that was created again before the first one was reported gone', async () => {
    const cache = createAtomCache<number>();
    getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(1));

    await nextTask();
    runGarbageCollector();
    // The first atom is gone, but its report has not arrived yet. The slice
    // is asked for again right now, and this time the atom is held.
    const createdAgain = getOrCreateCachedAtom(cache, ['posts', 'p1'], () =>
      atom(2)
    );

    // Now the report of the FIRST atom arrives. It must leave the entry
    // alone, because the entry holds a living atom.
    await nextTask();
    await nextTask();

    expect(getOrCreateCachedAtom(cache, ['posts', 'p1'], () => atom(3))).toBe(
      createdAgain
    );
  });
});

describe('the memory of replaced values (internal)', () => {
  test('the first fields and the first ids of an entity are given up once they are replaced', async () => {
    const store = createStore();
    const graphStore = createJotaiGraphStore(store, createAdapterRegistry());

    const writeFirstValues = (): {
      weakFields: WeakRef<object>;
      weakIds: WeakRef<object>;
    } => {
      const fields = { id: 'p1', title: 'Post 1' };
      const ids = ['c1'];
      graphStore.writeEntities('posts', [
        { id: 'p1', fields, lists: new Map([['comments', ids]]) }
      ]);

      return { weakFields: new WeakRef(fields), weakIds: new WeakRef(ids) };
    };

    const { weakFields, weakIds } = writeFirstValues();

    graphStore.writeEntities('posts', [
      {
        id: 'p1',
        fields: { id: 'p1', title: 'Post 1 updated' },
        lists: new Map([['comments', ['c1', 'c2']]])
      }
    ]);
    await collectGarbage();

    // The entity is still stored, with its new values. The values it was
    // created with are not kept anywhere.
    expect(graphStore.readEntity('posts', 'p1')).toEqual({
      id: 'p1',
      title: 'Post 1 updated'
    });
    expect(weakFields.deref()).toBeUndefined();
    expect(weakIds.deref()).toBeUndefined();
  });
});

describe('the memory of a removed entity (internal)', () => {
  test('its record is given up once nobody holds it', async () => {
    const store = createStore();
    const registry = createAdapterRegistry();
    const graphStore = createJotaiGraphStore(store, registry);
    const selectors = createGraphSelectors(registry);

    // Written and read in a function of its own, so that no variable of the
    // test keeps the record alive.
    const writeAndRead = (): WeakRef<object> => {
      const fields = { id: 'p1', title: 'Post 1' };
      graphStore.writeEntities('posts', [
        { id: 'p1', fields, lists: new Map() },
        { id: 'p2', fields: { id: 'p2' }, lists: new Map() }
      ]);

      // A reader looked at the entity once, through every selector.
      store.get(selectors.entityAtom('posts', 'p1'));
      store.get(selectors.entityFieldsAtom('posts', 'p1'));
      store.get(selectors.relationPathListAtom('posts', 'p1'));

      return new WeakRef(fields);
    };

    const weakRecord = writeAndRead();
    await collectGarbage();

    // Stored: the store holds the record.
    expect(weakRecord.deref()).toBeDefined();

    graphStore.removeEntity('posts', 'p1');
    await collectGarbage();

    expect(weakRecord.deref()).toBeUndefined();
  });
});
