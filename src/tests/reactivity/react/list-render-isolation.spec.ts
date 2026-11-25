// @vitest-environment happy-dom
import { createElement, memo, type FunctionComponent } from 'react';

import { afterEach, describe, expect, test } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { Provider, useAtomValue } from 'jotai';
import { createStore } from 'jotai/vanilla';

import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';

/**
 * Rows that each read their own entity by id, the way a component tree reads
 * a bucket.
 *
 * Two things can make a row render again, and the tests keep them apart:
 *
 * 1. The store notifies the row, because the entity it reads changed. This
 *    is what the library decides. A row whose entity did not change is never
 *    notified ("rows on their own").
 * 2. The component above the row rendered. React then renders the row with
 *    it, whatever the row reads ("a list of plain rows"), unless the row is
 *    wrapped in `memo` ("a list of memoised rows").
 *
 * `memo` belongs on the row and nowhere else: at the boundary between the
 * list, which has to render when an entity is added or removed, and a row,
 * which does not. The last group is the pattern the README recommends.
 *
 * Adding or removing an entity replaces the bucket's set of entities. Every
 * mounted row looks its entity up again when that happens, but the look-up
 * alone must not make any row render.
 */

type RenderCounts = {
  list: number;
  rows: Map<string, number>;
};

type RowProps = { id: string };

const asText = (value: unknown): string | undefined => {
  return typeof value === 'string' ? value : undefined;
};

const createCounts = (): RenderCounts => {
  return { list: 0, rows: new Map<string, number>() };
};

/** A row component that reads its post by id and counts its renders. */
const createRow = (
  adapter: SeedGraphAdapter,
  counts: RenderCounts
): FunctionComponent<RowProps> => {
  return ({ id }) => {
    counts.rows.set(id, (counts.rows.get(id) ?? 0) + 1);
    const post = useAtomValue(adapter.selectors.entityAtom('posts', id));

    return createElement('li', { 'data-testid': id }, asText(post?.title));
  };
};

type RowKind = 'plain' | 'memoised';

/**
 * Mounts a list that reads the bucket's id order and renders one row per id.
 * The list itself is always a plain component.
 */
const renderPostList = (
  adapter: SeedGraphAdapter,
  rowKind: RowKind = 'plain'
): RenderCounts => {
  const counts = createCounts();
  const PlainRow = createRow(adapter, counts);
  const Row = rowKind === 'memoised' ? memo(PlainRow) : PlainRow;

  const List: FunctionComponent = () => {
    counts.list += 1;
    const ids = useAtomValue(adapter.selectors.orderAtom('posts'));

    return createElement(
      'ul',
      null,
      ids.map(id => createElement(Row, { key: id, id }))
    );
  };

  render(createElement(Provider, { store: adapter.store }, createElement(List)));

  return counts;
};

/**
 * Mounts rows for the given ids directly, with no component above them that
 * could render. A row that renders here was notified by the store.
 */
const renderRowsOnTheirOwn = (
  adapter: SeedGraphAdapter,
  ids: readonly string[]
): RenderCounts => {
  const counts = createCounts();
  const Row = createRow(adapter, counts);

  render(
    createElement(
      Provider,
      { store: adapter.store },
      ids.map(id => createElement(Row, { key: id, id }))
    )
  );

  return counts;
};

const resetCounts = (counts: RenderCounts): void => {
  counts.list = 0;
  counts.rows.clear();
};

const rowRenders = (counts: RenderCounts): Record<string, number> => {
  return Object.fromEntries(counts.rows);
};

afterEach(() => {
  cleanup();
});

describe('rows on their own: what the store notifies', () => {
  test('an update of one entity renders its row and no other', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderRowsOnTheirOwn(adapter, ['p1', 'p2']);
    resetCounts(counts);

    act(() => {
      adapter.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { title: 'Post 1 updated' }
      });
    });

    expect(rowRenders(counts)).toEqual({ p1: 1 });
  });

  test('an add renders no row that was there', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderRowsOnTheirOwn(adapter, ['p1', 'p2']);
    resetCounts(counts);

    act(() => {
      adapter.crud.create({
        bucketKey: 'posts',
        id: 'p3',
        entity: { title: 'Post 3', comments: [] }
      });
    });

    expect(rowRenders(counts)).toEqual({});
  });

  test('an ingest of several new entities renders no row that was there', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderRowsOnTheirOwn(adapter, ['p1', 'p2']);
    resetCounts(counts);

    act(() => {
      adapter.ingest.normalized({
        entities: {
          posts: {
            p3: { id: 'p3', title: 'Post 3', comments: [] },
            p4: { id: 'p4', title: 'Post 4', comments: [] },
            p5: { id: 'p5', title: 'Post 5', comments: [] }
          }
        },
        result: undefined
      });
    });

    expect(rowRenders(counts)).toEqual({});
  });

  test('a removal renders the row of the removed entity and no other', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderRowsOnTheirOwn(adapter, ['p1', 'p2']);
    resetCounts(counts);

    act(() => {
      adapter.crud.remove({ bucketKey: 'posts', id: 'p2' });
    });

    // The row of p2 is still mounted here and now reads `undefined`.
    expect(rowRenders(counts)).toEqual({ p2: 1 });
  });

  test('a row mounted before its entity exists renders when it arrives', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderRowsOnTheirOwn(adapter, ['p1', 'p9']);
    resetCounts(counts);

    act(() => {
      adapter.crud.create({
        bucketKey: 'posts',
        id: 'p9',
        entity: { title: 'Post 9', comments: [] }
      });
    });

    expect(rowRenders(counts)).toEqual({ p9: 1 });
  });
});

describe('a list of plain rows: what React renders', () => {
  test('the first render shows the list and every row once', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);

    const counts = renderPostList(adapter);

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p1: 1, p2: 1 });
  });

  test('an update of one entity renders its row, not the list or another row', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { title: 'Post 1 updated' }
      });
    });

    expect(counts.list).toBe(0);
    expect(rowRenders(counts)).toEqual({ p1: 1 });
  });

  test('an add renders the list once, and React renders its rows with it', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.crud.create({
        bucketKey: 'posts',
        id: 'p3',
        entity: { title: 'Post 3', comments: [] }
      });
    });

    expect(counts.list).toBe(1);
    // p1 and p2 render because the list above them rendered, not because
    // the store notified them: see "an add renders no row that was there".
    expect(rowRenders(counts)).toEqual({ p1: 1, p2: 1, p3: 1 });
  });

  test('an ingest of several new entities renders the list once', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.ingest.normalized({
        entities: {
          posts: {
            p3: { id: 'p3', title: 'Post 3', comments: [] },
            p4: { id: 'p4', title: 'Post 4', comments: [] },
            p5: { id: 'p5', title: 'Post 5', comments: [] }
          }
        },
        result: undefined
      });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p1: 1, p2: 1, p3: 1, p4: 1, p5: 1 });
  });

  test('a removal renders the list once, with the rows that stay', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.crud.remove({ bucketKey: 'posts', id: 'p2' });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p1: 1 });
  });

  test('an add to another bucket renders nothing here', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.crud.create({
        bucketKey: 'users',
        id: 'u2',
        entity: { name: 'Grace' }
      });
    });

    expect(counts.list).toBe(0);
    expect(rowRenders(counts)).toEqual({});
  });
});

describe('a list of memoised rows: the recommended pattern', () => {
  test('an update of one entity renders its row, not the list or another row', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter, 'memoised');
    resetCounts(counts);

    act(() => {
      adapter.crud.update({
        bucketKey: 'posts',
        id: 'p1',
        partial: { title: 'Post 1 updated' }
      });
    });

    expect(counts.list).toBe(0);
    expect(rowRenders(counts)).toEqual({ p1: 1 });
  });

  test('an add renders the list and the new row, not the rows that were there', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter, 'memoised');
    resetCounts(counts);

    act(() => {
      adapter.crud.create({
        bucketKey: 'posts',
        id: 'p3',
        entity: { title: 'Post 3', comments: [] }
      });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p3: 1 });
  });

  test('an ingest of several new entities renders the list once and each new row once', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter, 'memoised');
    resetCounts(counts);

    act(() => {
      adapter.ingest.normalized({
        entities: {
          posts: {
            p3: { id: 'p3', title: 'Post 3', comments: [] },
            p4: { id: 'p4', title: 'Post 4', comments: [] },
            p5: { id: 'p5', title: 'Post 5', comments: [] }
          }
        },
        result: undefined
      });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p3: 1, p4: 1, p5: 1 });
  });

  test('a removal renders the list, not the rows that stay', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter, 'memoised');
    resetCounts(counts);

    act(() => {
      adapter.crud.remove({ bucketKey: 'posts', id: 'p2' });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({});
  });

  test('one ingest that changes an entity and adds one renders exactly those two rows', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter, 'memoised');
    resetCounts(counts);

    act(() => {
      adapter.ingest.normalized({
        entities: {
          posts: {
            p1: { id: 'p1', title: 'Post 1 updated' },
            p3: { id: 'p3', title: 'Post 3', comments: [] }
          }
        },
        result: undefined
      });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({ p1: 1, p3: 1 });
  });
});
