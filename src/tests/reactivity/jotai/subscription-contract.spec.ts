import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'jotai/vanilla';
import type { EntityCrudUtils } from '../../../adapter';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter,
  type SeedGraphDebug
} from '../../shared/graph-schema';
import type { TestScenario } from '../types';

type JotaiSubScenarioInput = {
  build: () => {
    adapter: SeedGraphAdapter;
    crud: EntityCrudUtils;
    debug: SeedGraphDebug;
  };
  beforeMutation?: (input: {
    unsubscribe: () => void;
  }) => void;
  runMutation: (input: {
    crud: EntityCrudUtils;
  }) => void;
};

type JotaiSubScenarioExpected = {
  unsubscribeType: 'function';
  listenerCallCount: number;
  listenerLastTitle: string;
  warningCallCount: number;
};

/**
 * What `subscribeEntity` calls back with on a widely typed adapter (see
 * `createSeedGraphAdapter`).
 * Giving the mock this type keeps its recorded calls typed; a bare `vi.fn()`
 * records them as `any[]`.
 */
type EntityListener = (value: Record<string, unknown> | undefined) => void;

const createSinglePostPayload = () => {
  return {
    entities: {
      posts: {
        p1: { id: 'p1', title: 'Post 1' }
      }
    },
    result: 'p1'
  };
};

describe('Jotai sub subscription contract', () => {
  const scenarios: TestScenario<JotaiSubScenarioInput, JotaiSubScenarioExpected>[] =
    [
      {
        id: 'with-store-sub',
        description:
          'subscribeEntity uses Jotai store.sub and emits on a subsequent single update',
        input: {
          build: () => {
            const adapter = createSeedGraphAdapter(createStore());
            const crud = adapter.crud;
            const debug = adapter.debug;
            adapter.ingest.normalized(createSinglePostPayload());
            return { adapter, crud, debug };
          },
          runMutation: ({ crud }) => {
            crud.update({
              bucketKey: 'posts',
              id: 'p1',
              partial: {
                title: 'Post 1 updated'
              }
            });
          }
        },
        expected: {
          unsubscribeType: 'function',
          listenerCallCount: 2,
          listenerLastTitle: 'Post 1 updated',
          warningCallCount: 0
        }
      },
      {
        id: 'with-store-sub-unsubscribe',
        description:
          'unsubscribe stops subsequent update notifications when Jotai store.sub is available',
        input: {
          build: () => {
            const adapter = createSeedGraphAdapter(createStore());
            const crud = adapter.crud;
            const debug = adapter.debug;
            adapter.ingest.normalized(createSinglePostPayload());
            return { adapter, crud, debug };
          },
          beforeMutation: ({ unsubscribe }) => {
            unsubscribe();
          },
          runMutation: ({ crud }) => {
            crud.update({
              bucketKey: 'posts',
              id: 'p1',
              partial: {
                title: 'Post 1 updated'
              }
            });
          }
        },
        expected: {
          unsubscribeType: 'function',
          listenerCallCount: 1,
          listenerLastTitle: 'Post 1',
          warningCallCount: 0
        }
      }
    ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listener = vi.fn<EntityListener>();

    const { crud, debug } = input.build();
    const unsubscribe = debug.subscribeEntity('posts', 'p1', listener);

    input.beforeMutation?.({ unsubscribe });
    input.runMutation({ crud });

    expect(typeof unsubscribe).toBe(expected.unsubscribeType);
    expect(listener).toHaveBeenCalledTimes(expected.listenerCallCount);

    // Same check as `toHaveBeenLastCalledWith(expect.objectContaining(...))`:
    // exactly one argument, carrying at least these fields. Written against
    // the recorded call because `expect.objectContaining` is typed `any`.
    const lastCall = listener.mock.lastCall;
    expect(lastCall).toHaveLength(1);
    expect(lastCall?.[0]).toMatchObject({
      id: 'p1',
      title: expected.listenerLastTitle
    });

    expect(warnSpy).toHaveBeenCalledTimes(expected.warningCallCount);

    warnSpy.mockRestore();
  });
});
