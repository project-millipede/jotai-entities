import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { createSchemaBoundGraphAdapter } from '../../adapter/core';
import { schema } from '../../normalizer';

/**
 * `crud.create`, `crud.update` and `crud.upsert` take the id of an entity
 * from the call, not from the record:
 *
 * 1. A record without an `id` is stored under the id of the call.
 * 2. A record that carries the same `id` is accepted.
 * 3. A record that carries another `id` is rejected, and nothing is written.
 */

type Post = { id: string; title?: string };

const createGraph = () => {
  const post = schema<Post>().entity('posts');
  const { graph } = createSchemaBoundGraphAdapter({
    store: createStore(),
    schema: [post]
  });

  return graph;
};

describe('crud: the id of a record is the id of the call', () => {
  test('a record without an id is stored under the id of the call', () => {
    const graph = createGraph();

    graph.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Hello' }
    });

    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'Hello'
    });
  });

  test('a record that carries the same id is accepted', () => {
    const graph = createGraph();

    graph.crud.upsert({
      bucketKey: 'posts',
      id: 'p1',
      partial: { id: 'p1', title: 'Hello' }
    });

    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'Hello'
    });
  });

  test('create with another id in the record is rejected', () => {
    const graph = createGraph();

    expect(() =>
      graph.crud.create({
        bucketKey: 'posts',
        id: 'p1',
        entity: { id: 'p2', title: 'Hello' }
      })
    ).toThrow(
      new TypeError(
        'Entity "posts": the id "p2" of the record does not match the id "p1" of the call.'
      )
    );
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toBeUndefined();
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p2' })).toBeUndefined();
  });

  test('update with another id in the record is rejected and writes nothing', () => {
    const graph = createGraph();
    graph.crud.create({
      bucketKey: 'posts',
      id: 'p1',
      entity: { title: 'Hello' }
    });

    expect(() =>
      graph.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { id: 'p2', title: 'Changed' }
      })
    ).toThrow(
      new TypeError(
        'Entity "posts": the id "p2" of the record does not match the id "p1" of the call.'
      )
    );
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toEqual({
      id: 'p1',
      title: 'Hello'
    });
  });

  test('upsert with another id in the record is rejected', () => {
    const graph = createGraph();

    expect(() =>
      graph.crud.upsert({
        bucketKey: 'posts',
        id: 'p1',
        partial: { id: 'p2' }
      })
    ).toThrow(
      new TypeError(
        'Entity "posts": the id "p2" of the record does not match the id "p1" of the call.'
      )
    );
    expect(graph.crud.read({ bucketKey: 'posts', id: 'p1' })).toBeUndefined();
  });
});
