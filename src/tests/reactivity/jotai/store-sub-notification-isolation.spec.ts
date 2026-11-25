import { describe, expect, test } from 'vitest';
import { createStore } from 'jotai/vanilla';
import type { EntityCrudUtils } from '../../../adapter';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter
} from '../../shared/graph-schema';
import { seedGraph } from '../graph-seed';
import {
  createStoreNotificationCounts,
  subscribeTrackedStoreAtoms,
  type StoreNotificationCounts
} from '../store-fixtures';
import type { TestScenario } from '../types';

type StoreNotificationScenarioInput = {
  runMutation: (input: {
    adapter: SeedGraphAdapter;
    crud: EntityCrudUtils;
  }) => void;
};

describe('adapter store notification isolation', () => {
  const scenarios: TestScenario<
    StoreNotificationScenarioInput,
    StoreNotificationCounts
  >[] = [
    {
      id: 'post-title-update',
      description: 'updating posts/p2 title only notifies p2 entity subscribers',
      input: {
        runMutation: ({ crud }) => {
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
        p1Entity: 0,
        p2Entity: 1,
        p1Comments: 0,
        usersEntity: 0,
        postsOrder: 0,
        postsSize: 0
      }
    },
    {
      id: 'post-relation-update',
      description:
        'updating posts/p1 comments notifies p1 entity + p1 relation subscribers only',
      input: {
        runMutation: ({ crud }) => {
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
        p1Entity: 1,
        p2Entity: 0,
        p1Comments: 1,
        usersEntity: 0,
        postsOrder: 0,
        postsSize: 0
      }
    },
    {
      id: 'unrelated-bucket-update',
      description:
        'updating unrelated users bucket does not notify posts subscribers',
      input: {
        runMutation: ({ crud }) => {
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
        p1Entity: 0,
        p2Entity: 0,
        p1Comments: 0,
        usersEntity: 1,
        postsOrder: 0,
        postsSize: 0
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const adapter = createSeedGraphAdapter(createStore());
    const crud = adapter.crud;
    seedGraph(adapter);

    const counts = createStoreNotificationCounts();
    const unsubscribe = subscribeTrackedStoreAtoms(adapter, counts);

    input.runMutation({ adapter, crud });

    expect(counts).toEqual(expected);

    unsubscribe();
  });
});
