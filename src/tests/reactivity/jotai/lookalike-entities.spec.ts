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

});
