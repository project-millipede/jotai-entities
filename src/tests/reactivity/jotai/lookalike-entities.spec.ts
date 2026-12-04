import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import { createSchemaBoundGraphAdapter } from '../../../adapter';
import { schema } from '../../../normalizer';

/**
 * Two different entities never share what is stored for them, whatever
 * characters their bucket keys and ids contain.
 *
 * `a` / `b:c` and `a:b` / `c` read the same when bucket and id are written
 * one after the other with a colon between them. They are still two entities.
 */

type Tag = { id: string; label: string };

type Item = { id: string; label: string; tags: Tag[] };

const createLookalikeAdapter = () => {
  const tag = schema<Tag>().entity('tags');
  const left = schema<Item>().entity('a', { tags: [tag] });
  const right = schema<Item>().entity('a:b', { tags: [tag] });
  const { graph, ingestPayload } = createSchemaBoundGraphAdapter({
    store: createStore(),
    schema: { left: [left], right: [right] }
  });

  return { graph, ingestPayload };
};

describe('entities whose bucket and id read alike', () => {
  test('each keeps its own record', () => {
    const { graph } = createLookalikeAdapter();

    expect(
      graph.crud.create({
        bucketKey: 'a',
        id: 'b:c',
        entity: { label: 'left', tags: ['t1'] }
      })
    ).toBe(true);
    expect(
      graph.crud.create({
        bucketKey: 'a:b',
        id: 'c',
        entity: { label: 'right', tags: ['t2'] }
      })
    ).toBe(true);

    expect(graph.crud.read({ bucketKey: 'a', id: 'b:c' })).toEqual({
      id: 'b:c',
      label: 'left',
      tags: ['t1']
    });
    expect(graph.crud.read({ bucketKey: 'a:b', id: 'c' })).toEqual({
      id: 'c',
      label: 'right',
      tags: ['t2']
    });
  });

  test('each keeps its own lists', () => {
    const { graph, ingestPayload } = createLookalikeAdapter();
    ingestPayload({
      entities: {
        a: { 'b:c': { id: 'b:c', label: 'left', tags: ['t1'] } },
        'a:b': { c: { id: 'c', label: 'right', tags: ['t2'] } },
        tags: {}
      },
      result: { left: ['b:c'], right: ['c'] }
    });

    graph.relationOps.appendIds({
      bucketKey: 'a',
      id: 'b:c',
      relationPath: 'tags',
      ids: ['t3']
    });

    expect(graph.query.bucket('a').relationIdList('b:c', 'tags')).toEqual([
      't1',
      't3'
    ]);
    expect(graph.query.bucket('a:b').relationIdList('c', 'tags')).toEqual([
      't2'
    ]);
  });

  test('removing one leaves the other', () => {
    const { graph, ingestPayload } = createLookalikeAdapter();
    ingestPayload({
      entities: {
        a: { 'b:c': { id: 'b:c', label: 'left', tags: [] } },
        'a:b': { c: { id: 'c', label: 'right', tags: [] } },
        tags: {}
      },
      result: { left: ['b:c'], right: ['c'] }
    });

    expect(graph.crud.remove({ bucketKey: 'a', id: 'b:c' })).toBe(true);

    expect(graph.crud.read({ bucketKey: 'a', id: 'b:c' })).toBeUndefined();
    expect(graph.crud.read({ bucketKey: 'a:b', id: 'c' })).toEqual({
      id: 'c',
      label: 'right',
      tags: []
    });
  });

  test('a write to one does not notify a reader of the other', () => {
    const { graph, ingestPayload } = createLookalikeAdapter();
    ingestPayload({
      entities: {
        a: { 'b:c': { id: 'b:c', label: 'left', tags: [] } },
        'a:b': { c: { id: 'c', label: 'right', tags: [] } },
        tags: {}
      },
      result: { left: ['b:c'], right: ['c'] }
    });

    let notifications = 0;
    const unsubscribe = graph.store.sub(
      graph.selectors.entityAtom('a:b', 'c'),
      () => {
        notifications += 1;
      }
    );

    graph.crud.update({
      bucketKey: 'a',
      id: 'b:c',
      partial: { label: 'left updated' }
    });

    expect(notifications).toBe(0);

    unsubscribe();
  });
});
