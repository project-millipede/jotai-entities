import { describe, expect, test } from 'vitest';
import { atom, createStore, type Atom } from 'jotai/vanilla';
import type {
  EntityCrudUtils,
  GraphAdapterMutationEvent
} from '../../adapter';
import type { TestScenario } from '../shared/types';
import {
  createGraphSeedPayload,
  getGraphSeedBaseline
} from '../shared/graph-seed';
import {
  createSeedGraphAdapter,
  type SeedGraphAdapter,
  type SeedGraphPayload
} from '../shared/graph-schema';

type SelectorMutationScenarioInput = {
  runMutation: (crud: EntityCrudUtils) => void;
};

type SelectorMutationScenarioExpected = {
  p1Title?: string | undefined;
  p1CommentIds?: string[] | undefined;
  postsOrder?: string[];
  postsSize?: number;
  p1EntityExists?: boolean;
  p1RelationExists?: boolean;
};

type DerivedNotifications = {
  title: number;
  commentCount: number;
  viewModel: number;
};

type DerivedSelectorScenarioInput = {
  runMutation: (crud: EntityCrudUtils) => void;
};

type DerivedSelectorScenarioExpected = {
  notifications: DerivedNotifications;
  title: string;
  commentCount: number;
  viewModel: string;
};

type RuntimeResultScenarioInput = {
  payload: SeedGraphPayload;
};

type RuntimeResultScenarioExpected = {
  result: unknown;
  userIds: string[];
};

type IngestTimingScenarioInput = {
  payload: SeedGraphPayload;
};

type IngestTimingScenarioExpected = {
  kind: string;
};

/** The atoms `assertSelectorMutationOutcome` reads, by what they hold. */
type PostAtom = Atom<Record<string, unknown> | undefined>;
type CommentIdsAtom = Atom<string[] | undefined>;
type PostsOrderAtom = Atom<string[]>;
type PostsSizeAtom = Atom<number>;

const seedPostsGraph = (adapter: SeedGraphAdapter): void => {
  adapter.ingest.normalized(createGraphSeedPayload());
};

const createDerivedNotificationCounts = (): DerivedNotifications => {
  return {
    title: 0,
    commentCount: 0,
    viewModel: 0
  };
};

const assertSelectorMutationOutcome = (input: {
  adapter: SeedGraphAdapter;
  postAtom: PostAtom;
  commentIdsAtom: CommentIdsAtom;
  orderAtom: PostsOrderAtom;
  sizeAtom: PostsSizeAtom;
  expected: SelectorMutationScenarioExpected;
}): void => {
  const { adapter, postAtom, commentIdsAtom, orderAtom, sizeAtom, expected } = input;

  const p1Entity = adapter.store.get(postAtom);
  const p1CommentIds = adapter.store.get(commentIdsAtom);
  const order = adapter.store.get(orderAtom);
  const size = adapter.store.get(sizeAtom);

  if (Object.hasOwn(expected, 'p1EntityExists')) {
    expect(p1Entity !== undefined).toBe(expected.p1EntityExists);
  }

  if (Object.hasOwn(expected, 'p1RelationExists')) {
    expect(p1CommentIds !== undefined).toBe(expected.p1RelationExists);
  }

  if (Object.hasOwn(expected, 'p1Title')) {
    expect(p1Entity?.title).toBe(expected.p1Title);
  }

  if (Object.hasOwn(expected, 'p1CommentIds')) {
    expect(p1CommentIds).toEqual(expected.p1CommentIds);
  }

  if (Object.hasOwn(expected, 'postsOrder')) {
    expect(order).toEqual(expected.postsOrder);
  }

  if (Object.hasOwn(expected, 'postsSize')) {
    expect(size).toBe(expected.postsSize);
  }
};

describe('adapter selectors', () => {
  describe('selector reference stability', () => {
    const scenarios: TestScenario<{ bucketKey: string; id: string }, { sameReference: boolean }>[] = [
      {
        id: 'stable-entity-selector-reference',
        description: 'entity selector atom reference is stable per bucket/id key',
        input: {
          bucketKey: 'posts',
          id: 'p1'
        },
        expected: {
          sameReference: true
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());

      const atomA = adapter.selectors.entityAtom(input.bucketKey, input.id);
      const atomB = adapter.selectors.entityAtom(input.bucketKey, input.id);

      expect(atomA === atomB).toBe(expected.sameReference);
    });
  });

  describe('baseline from seed graph', () => {
    const scenarios: TestScenario<{}, ReturnType<typeof getGraphSeedBaseline>>[] = [
      {
        id: 'seed-baseline-projection',
        description:
          'selector atoms reflect canonical seed baseline for order/size/title/relation ids',
        input: {},
        expected: getGraphSeedBaseline()
      }
    ];

    test.for(scenarios)('[$id] $description', ({ expected }) => {
      const adapter = createSeedGraphAdapter(createStore());
      seedPostsGraph(adapter);

      const postAtom = adapter.selectors.entityAtom('posts', 'p1');
      const commentIdsAtom = adapter.selectors.relationIdListAtom(
        'posts',
        'p1',
        'comments'
      );
      const orderAtom = adapter.selectors.orderAtom('posts');
      const sizeAtom = adapter.selectors.sizeAtom('posts');

      expect(adapter.store.get(orderAtom)).toEqual(expected.postsOrder);
      expect(adapter.store.get(sizeAtom)).toBe(expected.postsSize);
      expect(adapter.store.get(postAtom)?.title).toBe(expected.p1Title);
      expect(adapter.store.get(commentIdsAtom)).toEqual(expected.p1CommentIds);
    });
  });

  describe('selector CRUD propagation (single-action)', () => {
    const scenarios: TestScenario<
      SelectorMutationScenarioInput,
      SelectorMutationScenarioExpected
    >[] = [
      {
        id: 'entity-title-update',
        description: 'updating p1 title updates entity selector value only',
        input: {
          runMutation: crud => {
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
          p1EntityExists: true,
          p1RelationExists: true,
          p1Title: 'Post 1 updated',
          p1CommentIds: ['c1'],
          postsOrder: ['p1', 'p2'],
          postsSize: 2
        }
      },
      {
        id: 'relation-add',
        description: 'adding relation ids appends unique ids to relation selector value',
        input: {
          runMutation: crud => {
            crud.upsert({
              bucketKey: 'posts',
              id: 'p1',
              partial: {
                comments: ['c1', 'c2', 'c3']
              }
            });
          }
        },
        expected: {
          p1EntityExists: true,
          p1RelationExists: true,
          p1Title: 'Post 1',
          p1CommentIds: ['c1', 'c2', 'c3'],
          postsOrder: ['p1', 'p2'],
          postsSize: 2
        }
      },
      {
        id: 'relation-remove',
        description: 'removing relation ids removes existing ids and ignores missing ids',
        input: {
          runMutation: crud => {
            crud.upsert({
              bucketKey: 'posts',
              id: 'p1',
              partial: {
                comments: []
              }
            });
          }
        },
        expected: {
          p1EntityExists: true,
          p1RelationExists: true,
          p1Title: 'Post 1',
          p1CommentIds: [],
          postsOrder: ['p1', 'p2'],
          postsSize: 2
        }
      },
      {
        id: 'entity-delete',
        description:
          'deleting p1 removes entity/relation selector values and updates order/size',
        input: {
          runMutation: crud => {
            crud.remove({
              bucketKey: 'posts',
              id: 'p1'
            });
          }
        },
        expected: {
          p1EntityExists: false,
          p1RelationExists: false,
          p1Title: undefined,
          p1CommentIds: undefined,
          postsOrder: ['p2'],
          postsSize: 1
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());
      const crud = adapter.crud;

      const postAtom = adapter.selectors.entityAtom('posts', 'p1');
      const commentIdsAtom = adapter.selectors.relationIdListAtom(
        'posts',
        'p1',
        'comments'
      );
      const orderAtom = adapter.selectors.orderAtom('posts');
      const sizeAtom = adapter.selectors.sizeAtom('posts');

      seedPostsGraph(adapter);
      input.runMutation(crud);

      assertSelectorMutationOutcome({
        adapter,
        postAtom,
        commentIdsAtom,
        orderAtom,
        sizeAtom,
        expected
      });
    });
  });

  describe('derived selector composition and notifications', () => {
    const scenarios: TestScenario<
      DerivedSelectorScenarioInput,
      DerivedSelectorScenarioExpected
    >[] = [
      {
        id: 'unrelated-post-update',
        description:
          'updating posts/p2 does not notify p1-derived selector subscriptions',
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
          notifications: {
            title: 0,
            commentCount: 0,
            viewModel: 0
          },
          title: 'Post 1',
          commentCount: 1,
          viewModel: 'Post 1 (1)'
        }
      },
      {
        id: 'p1-title-update',
        description:
          'updating posts/p1 title notifies title + composed view model subscribers',
        input: {
          runMutation: crud => {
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
          notifications: {
            title: 1,
            commentCount: 0,
            viewModel: 1
          },
          title: 'Post 1 updated',
          commentCount: 1,
          viewModel: 'Post 1 updated (1)'
        }
      },
      {
        id: 'p1-comments-update',
        description:
          'adding relation ids notifies comment-count + composed view model subscribers',
        input: {
          runMutation: crud => {
            crud.upsert({
              bucketKey: 'posts',
              id: 'p1',
              partial: {
                comments: ['c1', 'c2', 'c3']
              }
            });
          }
        },
        expected: {
          notifications: {
            title: 0,
            commentCount: 1,
            viewModel: 1
          },
          title: 'Post 1',
          commentCount: 3,
          viewModel: 'Post 1 (3)'
        }
      }
    ];

    test.for(scenarios)('[$id] $description', ({ input, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());
      const crud = adapter.crud;
      seedPostsGraph(adapter);

      const p1EntityAtom = adapter.selectors.entityAtom('posts', 'p1');
      const p1CommentsAtom = adapter.selectors.relationIdListAtom(
        'posts',
        'p1',
        'comments'
      );

      const p1TitleAtom = atom(get => {
        const title = get(p1EntityAtom)?.title;
        return typeof title === 'string' ? title : undefined;
      });

      const p1CommentCountAtom = atom(get => {
        const ids = get(p1CommentsAtom) ?? [];
        return ids.length;
      });

      const p1ViewModelAtom = atom(get => {
        const title = get(p1TitleAtom);
        const count = get(p1CommentCountAtom);
        return title ? `${title} (${count})` : undefined;
      });

      const notifications = createDerivedNotificationCounts();

      const unsubscribe = [
        adapter.store.sub(p1TitleAtom, () => {
          notifications.title += 1;
        }),
        adapter.store.sub(p1CommentCountAtom, () => {
          notifications.commentCount += 1;
        }),
        adapter.store.sub(p1ViewModelAtom, () => {
          notifications.viewModel += 1;
        })
      ];

      input.runMutation(crud);

      expect(notifications).toEqual(expected.notifications);
      expect(adapter.store.get(p1TitleAtom)).toBe(expected.title);
      expect(adapter.store.get(p1CommentCountAtom)).toBe(expected.commentCount);
      expect(adapter.store.get(p1ViewModelAtom)).toBe(expected.viewModel);

      for (const stop of unsubscribe) {
        stop();
      }
    });
  });

  describe('runtime atoms and mutation telemetry', () => {
    const resultScenarios: TestScenario<
      RuntimeResultScenarioInput,
      RuntimeResultScenarioExpected
    >[] = [
      {
        id: 'result-atom-direct-read',
        description: 'runtime exposes result atom and bucket keys without bridge',
        input: {
          payload: {
            entities: {
              users: {
                u1: { id: 'u1', name: 'Ada' }
              }
            },
            result: ['u1']
          }
        },
        expected: {
          result: ['u1'],
          userIds: ['u1']
        }
      }
    ];

    test.for(resultScenarios)('[$id] $description', ({ input, expected }) => {
      const adapter = createSeedGraphAdapter(createStore());
      adapter.ingest.normalized(input.payload);

      expect(adapter.query.result()).toEqual(expected.result);
      expect(adapter.query.bucket('users').idList()).toEqual(expected.userIds);
    });

    const timingScenarios: TestScenario<
      IngestTimingScenarioInput,
      IngestTimingScenarioExpected
    >[] = [
      {
        id: 'ingest-duration-event',
        description: 'onMutation receives ingest timing metrics',
        input: {
          payload: {
            entities: {
              users: {
                u1: { id: 'u1', name: 'Ada' }
              }
            },
            result: 'u1'
          }
        },
        expected: {
          kind: 'ingest'
        }
      }
    ];

    test.for(timingScenarios)('[$id] $description', ({ input, expected }) => {
      const mutationEvents: GraphAdapterMutationEvent[] = [];
      const adapter = createSeedGraphAdapter(createStore(), {
        onMutation: event => {
          mutationEvents.push(event);
        }
      });

      adapter.ingest.normalized(input.payload);

      const ingestEvent = mutationEvents.find(event => event.kind === expected.kind);

      // The timing fields exist on the ingest variant only; narrowing on the
      // discriminant is what makes them readable.
      if (ingestEvent?.kind !== 'ingest') {
        throw new Error('Expected an ingest mutation event.');
      }

      expect(typeof ingestEvent.startedAtMs).toBe('number');
      expect(typeof ingestEvent.endedAtMs).toBe('number');
      expect(typeof ingestEvent.durationMs).toBe('number');
      expect(ingestEvent.durationMs >= 0).toBe(true);
    });
  });
});
