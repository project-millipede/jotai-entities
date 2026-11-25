import { describe, expect, expectTypeOf, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import {
  createRegistryBoundGraphAdapter,
  createSchemaBoundGraphAdapter
} from '../../../adapter';
import {
  createSeedGraphAdapter,
  createSeedSchemas,
  type SeedPost
} from '../../shared/graph-schema';
import { createGraphSeedPayload } from '../../shared/graph-seed';

/**
 * Two slices have no bucket and id to ask for: the `result` of the payload
 * that was ingested last, and the list of buckets that hold entities. Both
 * are handed out as atoms, so a component can follow them like any other
 * slice.
 */

describe('resultAtom', () => {
  test('holds the result of the payload ingested last', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { resultAtom } = adapter.selectors;

    expect(adapter.store.get(resultAtom)).toBeUndefined();

    adapter.ingest.normalized(createGraphSeedPayload());
    expect(adapter.store.get(resultAtom)).toBe('p1');

    adapter.ingest.normalized({ entities: {}, result: 'p2' });
    expect(adapter.store.get(resultAtom)).toBe('p2');
    expect(adapter.store.get(resultAtom)).toBe(adapter.query.result());
  });

  test('notifies its readers when another result is ingested, and only then', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { resultAtom } = adapter.selectors;

    let notifications = 0;
    const unsubscribe = adapter.store.sub(resultAtom, () => {
      notifications += 1;
    });

    adapter.ingest.normalized(createGraphSeedPayload());
    expect(notifications).toBe(1);

    // A write that leaves the result alone.
    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });
    expect(notifications).toBe(1);

    adapter.ingest.normalized({ entities: {}, result: 'p2' });
    expect(notifications).toBe(2);

    unsubscribe();
  });

  test('is the same atom every time it is asked for', () => {
    const adapter = createSeedGraphAdapter(createStore());

    expect(adapter.selectors.resultAtom).toBe(adapter.selectors.resultAtom);
  });

  test('an equal result ingested again keeps its reference and notifies nobody', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { resultAtom } = adapter.selectors;

    adapter.ingest.normalized({ entities: {}, result: ['p1', 'p2'] });
    const resultBefore = adapter.store.get(resultAtom);

    let notifications = 0;
    const unsubscribe = adapter.store.sub(resultAtom, () => {
      notifications += 1;
    });

    // A new array with the same ids: the same result.
    adapter.ingest.normalized({ entities: {}, result: ['p1', 'p2'] });

    expect(notifications).toBe(0);
    expect(adapter.store.get(resultAtom)).toBe(resultBefore);

    // Another order is another result.
    adapter.ingest.normalized({ entities: {}, result: ['p2', 'p1'] });

    expect(notifications).toBe(1);
    expect(adapter.store.get(resultAtom)).toEqual(['p2', 'p1']);

    unsubscribe();
  });

  test('is typed with the result of the bound schema', () => {
    const { post } = createSeedSchemas();
    const { graph } = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    expectTypeOf(graph.selectors.resultAtom).toEqualTypeOf<
      Atom<string[] | undefined>
    >();
  });
});

describe('bucketKeysAtom', () => {
  test('lists the buckets that hold an entity, in the order they first appeared', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { bucketKeysAtom } = adapter.selectors;

    expect(adapter.store.get(bucketKeysAtom)).toEqual([]);

    adapter.ingest.normalized(createGraphSeedPayload());

    expect(adapter.store.get(bucketKeysAtom)).toEqual([
      'posts',
      'comments',
      'users'
    ]);
  });

  test('drops a bucket that loses its last entity and takes it back', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { bucketKeysAtom } = adapter.selectors;
    adapter.ingest.normalized(createGraphSeedPayload());

    adapter.crud.remove({ bucketKey: 'users', id: 'u1' });
    expect(adapter.store.get(bucketKeysAtom)).toEqual(['posts', 'comments']);

    adapter.crud.create({
      bucketKey: 'users',
      id: 'u2',
      entity: { name: 'Grace' }
    });
    expect(adapter.store.get(bucketKeysAtom)).toEqual([
      'posts',
      'comments',
      'users'
    ]);
  });

  test('notifies only when the list of buckets changes', () => {
    const adapter = createSeedGraphAdapter(createStore());
    const { bucketKeysAtom } = adapter.selectors;
    adapter.ingest.normalized(createGraphSeedPayload());
    const keysBefore = adapter.store.get(bucketKeysAtom);

    let notifications = 0;
    const unsubscribe = adapter.store.sub(bucketKeysAtom, () => {
      notifications += 1;
    });

    // Another entity in a bucket that exists, an update, a removal that
    // leaves the bucket with entities: the list of buckets stays as it is.
    adapter.crud.create({
      bucketKey: 'posts',
      id: 'p3',
      entity: { title: 'Post 3', comments: [] }
    });
    adapter.crud.update({
      bucketKey: 'posts',
      id: 'p1',
      partial: { title: 'Post 1 updated' }
    });
    adapter.crud.remove({ bucketKey: 'posts', id: 'p2' });

    expect(notifications).toBe(0);
    expect(adapter.store.get(bucketKeysAtom)).toBe(keysBefore);

    adapter.crud.remove({ bucketKey: 'users', id: 'u1' });
    expect(notifications).toBe(1);

    unsubscribe();
  });

  test('is the same atom every time it is asked for', () => {
    const adapter = createSeedGraphAdapter(createStore());

    expect(adapter.selectors.bucketKeysAtom).toBe(
      adapter.selectors.bucketKeysAtom
    );
  });
});

/**
 * A caller of `ingest` learns the ids only from the returned `result`, and
 * that value is a snapshot. Together with it the bound adapters hand back
 * the atom of the result, which keeps following later ingests.
 */
describe('what an ingest of a bound adapter hands back', () => {
  const createPost = (id: string): SeedPost => ({
    id,
    title: `Post ${id}`,
    comments: [{ id: `${id}-c1`, body: 'first' }]
  });

  test('[schema-bound ingest] the normalized payload and the result atom', () => {
    const { post } = createSeedSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });

    const ingested = bound.ingest([createPost('p1')]);

    expect(ingested.result).toEqual(['p1']);
    expect(ingested.entities.posts).toEqual({
      p1: { id: 'p1', title: 'Post p1', comments: ['p1-c1'] }
    });
    expect(ingested.resultAtom).toBe(bound.graph.selectors.resultAtom);
    expect(bound.graph.store.get(ingested.resultAtom)).toEqual(['p1']);
    expectTypeOf(ingested.resultAtom).toEqualTypeOf<
      Atom<string[] | undefined>
    >();
  });

  test('[schema-bound ingest] the atom follows a later ingest, the returned result does not', () => {
    const { post } = createSeedSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });
    const first = bound.ingest([createPost('p1')]);

    let notifications = 0;
    const unsubscribe = bound.graph.store.sub(first.resultAtom, () => {
      notifications += 1;
    });

    bound.ingest([createPost('p2'), createPost('p3')]);

    expect(first.result).toEqual(['p1']);
    expect(bound.graph.store.get(first.resultAtom)).toEqual(['p2', 'p3']);
    expect(notifications).toBe(1);

    unsubscribe();
  });

  test('[schema-bound ingestNormalized] the payload and the result atom', () => {
    const { post } = createSeedSchemas();
    const bound = createSchemaBoundGraphAdapter({
      store: createStore(),
      schema: [post]
    });
    const payload = bound.normalize([createPost('p1')]);

    const ingested = bound.ingestNormalized(payload);

    expect(ingested.result).toBe(payload.result);
    expect(ingested.entities).toBe(payload.entities);
    expect(ingested.resultAtom).toBe(bound.graph.selectors.resultAtom);
    expect(bound.graph.store.get(ingested.resultAtom)).toEqual(['p1']);
  });

  test('[registry-bound] root, entity and normalized ingest hand back the same atom', () => {
    const { post, comment } = createSeedSchemas();
    const bound = createRegistryBoundGraphAdapter({
      store: createStore(),
      registry: { posts: post, comments: comment },
      rootKey: 'posts'
    });
    const { resultAtom } = bound.graph.selectors;

    const root = bound.ingest.root(createPost('p1'));
    expect(root.result).toBe('p1');
    expect(root.resultAtom).toBe(resultAtom);
    expect(bound.graph.store.get(resultAtom)).toBe('p1');

    const entity = bound.ingest.entity('comments', { id: 'c9', body: 'ninth' });
    expect(entity.result).toBe('c9');
    expect(entity.resultAtom).toBe(resultAtom);
    expect(bound.graph.store.get(resultAtom)).toBe('c9');

    const normalized = bound.ingestNormalized({
      entities: { posts: { p2: { id: 'p2', title: 'Post p2', comments: [] } } },
      result: 'p2'
    });
    expect(normalized.result).toBe('p2');
    expect(normalized.resultAtom).toBe(resultAtom);
    expect(bound.graph.store.get(resultAtom)).toBe('p2');

    expectTypeOf(root.resultAtom).toEqualTypeOf<Atom<string | undefined>>();
  });
});
