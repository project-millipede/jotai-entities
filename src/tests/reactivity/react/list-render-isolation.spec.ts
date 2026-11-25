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
 * A list of rows, the way a component tree reads a bucket: the list reads the
 * bucket's id order, and each row reads its own entity by id.
 *
 * Adding or removing an entity replaces the bucket's set of entities. Every
 * mounted row looks its entity up again when that happens, but a row whose
 * entity is still the same one must not render again.
 */

type ListRenderCounts = {
  list: number;
  rows: Map<string, number>;
};

const asText = (value: unknown): string | undefined => {
  return typeof value === 'string' ? value : undefined;
};

/** Mounts a list of posts and counts the renders of the list and each row. */
const renderPostList = (adapter: SeedGraphAdapter): ListRenderCounts => {
  const counts: ListRenderCounts = { list: 0, rows: new Map<string, number>() };
  const { selectors } = adapter;

  type RowProps = { id: string };

  // `memo`: a row renders again only when its props or the atom it reads
  // change, not because the list above it rendered.
  const Row: FunctionComponent<RowProps> = memo(({ id }) => {
    counts.rows.set(id, (counts.rows.get(id) ?? 0) + 1);
    const post = useAtomValue(selectors.entityAtom('posts', id));

    return createElement('li', { 'data-testid': id }, asText(post?.title));
  });

  const List: FunctionComponent = () => {
    counts.list += 1;
    const ids = useAtomValue(selectors.orderAtom('posts'));

    return createElement(
      'ul',
      null,
      ids.map(id => createElement(Row, { key: id, id }))
    );
  };

  render(createElement(Provider, { store: adapter.store }, createElement(List)));

  return counts;
};

const resetCounts = (counts: ListRenderCounts): void => {
  counts.list = 0;
  counts.rows.clear();
};

const rowRenders = (counts: ListRenderCounts): Record<string, number> => {
  return Object.fromEntries(counts.rows);
};

afterEach(() => {
  cleanup();
});

describe('a list of rows', () => {
  test('the first render shows every row once', () => {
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

  test('an add renders the list and the new row, not the rows that were there', () => {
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
    expect(rowRenders(counts)).toEqual({ p3: 1 });
  });

  test('an ingest of several new entities renders the list once and each new row once', () => {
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
    expect(rowRenders(counts)).toEqual({ p3: 1, p4: 1, p5: 1 });
  });

  test('a removal renders the list, not the rows that stay', () => {
    const adapter = createSeedGraphAdapter(createStore());
    seedGraph(adapter);
    const counts = renderPostList(adapter);
    resetCounts(counts);

    act(() => {
      adapter.crud.remove({ bucketKey: 'posts', id: 'p2' });
    });

    expect(counts.list).toBe(1);
    expect(rowRenders(counts)).toEqual({});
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
