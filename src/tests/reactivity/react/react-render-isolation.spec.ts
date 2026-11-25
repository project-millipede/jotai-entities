// @vitest-environment happy-dom
import { Fragment, createElement, type FunctionComponent } from 'react';

import { afterEach, describe, expect, test } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

import { Provider, useAtomValue } from 'jotai';
import { createStore } from 'jotai/vanilla';

import type { EntityCrudUtils } from '../../../adapter';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';
import {
  createRenderCounts,
  resetRenderCounts,
  type RenderCounts
} from './render-fixtures';
import type { TestScenario } from '../types';

type ReactRenderScenarioInput = {
  runMutation: (crud: EntityCrudUtils) => void;
};

/**
 * Entity fields are `unknown` on a widely typed adapter (see
 * `createSeedGraphAdapter`). A field is rendered when it is a string and left
 * out otherwise.
 */
const asText = (value: unknown): string | undefined => {
  return typeof value === 'string' ? value : undefined;
};

/**
 * Mounts components wired to specific selector atoms so tests can assert
 * rerender isolation per mutation scenario.
 */
const renderTrackedViews = (
  adapter: SeedGraphAdapter,
  counts: RenderCounts
): void => {
  const p1EntityAtom = adapter.selectors.entityAtom('posts', 'p1');
  const p2EntityAtom = adapter.selectors.entityAtom('posts', 'p2');
  const p1CommentsAtom = adapter.selectors.relationIdListAtom(
    'posts',
    'p1',
    'comments'
  );
  const userAtom = adapter.selectors.entityAtom('users', 'u1');

  // Annotated as components: `createElement` on a bare arrow function infers
  // its props as `any`.
  const P1View: FunctionComponent = () => {
    counts.p1View += 1;
    const entity = useAtomValue(p1EntityAtom);
    return createElement('div', { 'data-testid': 'p1' }, asText(entity?.title));
  };

  const P2View: FunctionComponent = () => {
    counts.p2View += 1;
    const entity = useAtomValue(p2EntityAtom);
    return createElement('div', { 'data-testid': 'p2' }, asText(entity?.title));
  };

  const P1CommentsView: FunctionComponent = () => {
    counts.p1CommentsView += 1;
    const ids = useAtomValue(p1CommentsAtom) ?? [];
    return createElement('div', { 'data-testid': 'p1-comments' }, ids.join(','));
  };

  const UserView: FunctionComponent = () => {
    counts.userView += 1;
    const entity = useAtomValue(userAtom);
    return createElement('div', { 'data-testid': 'u1' }, asText(entity?.name));
  };

  render(
    createElement(
      Provider,
      { store: adapter.store },
      createElement(
        Fragment,
        null,
        createElement(P1View),
        createElement(P2View),
        createElement(P1CommentsView),
        createElement(UserView)
      )
    )
  );
};

afterEach(() => {
  cleanup();
});

describe('adapter React render isolation', () => {
  const scenarios: TestScenario<ReactRenderScenarioInput, RenderCounts>[] = [
    {
      id: 'post-title-update',
      description: 'only p2-bound component rerenders on p2 title update',
      input: {
        runMutation: crud => {
          crud.update({
            bucketKey: 'posts',
            id: 'p2',
            partial: {
              title: 'Post 2 updated'
            }
          });
        }
      },
      expected: {
        p1View: 0,
        p2View: 1,
        p1CommentsView: 0,
        userView: 0
      }
    },
    {
      id: 'post-comments-update',
      description: 'p1 entity + p1 comments components rerender on relation update',
      input: {
        runMutation: crud => {
          crud.upsert({
            bucketKey: 'posts',
            id: 'p1',
            partial: {
              comments: ['c1', 'c2']
            }
          });
        }
      },
      expected: {
        p1View: 1,
        p2View: 0,
        p1CommentsView: 1,
        userView: 0
      }
    },
    {
      id: 'user-update',
      description: 'only user-bound component rerenders on users/u1 update',
      input: {
        runMutation: crud => {
          crud.update({
            bucketKey: 'users',
            id: 'u1',
            partial: {
              name: 'Ada updated'
            }
          });
        }
      },
      expected: {
        p1View: 0,
        p2View: 0,
        p1CommentsView: 0,
        userView: 1
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const counts = createRenderCounts();
    const adapter = createSeedGraphAdapter(createStore());
    const crud = adapter.crud;

    seedGraph(adapter);
    renderTrackedViews(adapter, counts);

    // Ignore initial mount renders; assert update-time rerender isolation.
    resetRenderCounts(counts);

    act(() => {
      input.runMutation(crud);
    });

    expect(counts).toEqual(expected);
  });
});
