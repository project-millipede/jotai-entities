import { describe, expect, test, vi } from 'vitest';
import { createStore } from 'jotai/vanilla';
import {
  createGraphAdapter,
  type GraphAdapterDebug,
  type GraphAdapterHandle,
  type GraphAdapterStore
} from '../../../adapter';
import type { TestScenario } from '../types';

type ListenerMockScenarioInput = {
  build: () => {
    adapter: GraphAdapterHandle;
    debug: GraphAdapterDebug;
  };
};

type ListenerMockScenarioExpected = {
  unsubscribeType: 'undefined';
  listenerCallCount: number;
  listenerLastTitle: string;
  warningCallCount: number;
};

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

describe('listener mock subscription contract', () => {
  const scenarios: TestScenario<
    ListenerMockScenarioInput,
    ListenerMockScenarioExpected
  >[] = [
    {
      id: 'no-store-sub',
      description:
        'subscribeEntity emits once and returns undefined when store.sub is unavailable',
      input: {
        build: () => {
          const baseStore = createStore();
          const storeWithoutSub = {
            get: baseStore.get.bind(baseStore),
            set: baseStore.set.bind(baseStore)
          } as unknown as GraphAdapterStore;
          const adapter = createGraphAdapter(storeWithoutSub);
          const debug = adapter.debug;
          adapter.ingest.normalized(createSinglePostPayload());
          return { adapter, debug };
        }
      },
      expected: {
        unsubscribeType: 'undefined',
        listenerCallCount: 1,
        listenerLastTitle: 'Post 1',
        warningCallCount: 1
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const listener = vi.fn();

    const { debug } = input.build();
    const unsubscribe = debug.subscribeEntity('posts', 'p1', listener);

    expect(typeof unsubscribe).toBe(expected.unsubscribeType);
    expect(listener).toHaveBeenCalledTimes(expected.listenerCallCount);
    expect(listener).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'p1', title: expected.listenerLastTitle })
    );
    expect(warnSpy).toHaveBeenCalledTimes(expected.warningCallCount);

    warnSpy.mockRestore();
  });
});
