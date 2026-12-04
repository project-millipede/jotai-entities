import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createSeedGraphAdapter } from '../../shared/graph-schema';
import { createSeedPayload, seedGraph } from '../graph-seed';

/**
 * A slice whose data did not change must not notify anyone and must keep its
 * value reference. React re-renders a component only when the atom it reads
 * gets a different reference, so these guards are what keeps rendering minimal.
 *
 * The tests in `store-sub-notification-isolation.spec.ts` check that a write
 * leaves OTHER entities alone. These check the slices of the entity that is
 * written, and a write that changes nothing at all.
 */

describe('adapter writes leave unchanged slices silent', () => {

  test('an unchanged slice keeps its value reference', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    const p1EntityAtom = adapter.selectors.entityAtom('posts', 'p1');
    const p1CommentsAtom = adapter.selectors.relationIdListAtom(
      'posts',
      'p1',
      'comments'
    );
    const entityBefore = adapter.store.get(p1EntityAtom);
    const commentsBefore = adapter.store.get(p1CommentsAtom);

    // The same payload again: nothing changed, so both references stay.
    adapter.ingestPayload(createSeedPayload());

    expect(adapter.store.get(p1EntityAtom)).toBe(entityBefore);
    expect(adapter.store.get(p1CommentsAtom)).toBe(commentsBefore);

    // A new title: the entity is a new object, its comments list is not.
    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: {
        title: 'Post 1 updated'
      }
    });

    expect(adapter.store.get(p1EntityAtom)).not.toBe(entityBefore);
    expect(adapter.store.get(p1CommentsAtom)).toBe(commentsBefore);
  });
});
