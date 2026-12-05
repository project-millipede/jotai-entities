import { describe, expect, test } from 'vitest';
import { createStore, type Atom } from 'jotai/vanilla';
import type {
  EntityCrudUtils,
  GraphAdapterMutationEvent
} from '../../adapter';
import type { TestScenario } from '../shared/types';
import { createGraphSeedPayload } from '../shared/graph-seed';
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

type IngestEventScenarioInput = {
  /** Loaded one after the other into an empty store. */
  payloads: SeedGraphPayload[];
};

type IngestEventScenarioExpected = {
  events: GraphAdapterMutationEvent[];
};

/** The atoms `assertSelectorMutationOutcome` reads, by what they hold. */
type PostAtom = Atom<Record<string, unknown> | undefined>;
type CommentIdsAtom = Atom<string[] | undefined>;
type PostsOrderAtom = Atom<string[]>;
type PostsSizeAtom = Atom<number>;

const seedPostsGraph = (adapter: SeedGraphAdapter): void => {
  adapter.ingestPayload(createGraphSeedPayload());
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

  describe('selector CRUD propagation (single-action)', () => {
    const scenarios: TestScenario<
      SelectorMutationScenarioInput,
      SelectorMutationScenarioExpected
    >[] = [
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

  describe('runtime atoms and mutation telemetry', () => {

    const ada = { id: 'u1', name: 'Ada' };
    const bob = { id: 'u2', name: 'Bob' };
    const firstLoad: SeedGraphPayload = {
      entities: { users: { u1: ada, u2: bob } },
      result: 'u1'
    };

    const ingestScenarios: TestScenario<
      IngestEventScenarioInput,
      IngestEventScenarioExpected
    >[] = [
      {
        id: 'ingest-changed-event',
        description: 'onMutation says whether an ingest wrote anything',
        input: {
          payloads: [firstLoad, firstLoad]
        },
        expected: {
          events: [
            { kind: 'ingest', bucketKeys: ['users'], changed: true },
            { kind: 'ingest', bucketKeys: ['users'], changed: false }
          ]
        }
      },
      {
        id: 'ingest-result-only',
        description: 'another result alone counts as changed',
        input: {
          payloads: [firstLoad, { ...firstLoad, result: 'u2' }]
        },
        expected: {
          events: [
            { kind: 'ingest', bucketKeys: ['users'], changed: true },
            { kind: 'ingest', bucketKeys: ['users'], changed: true }
          ]
        }
      },
      {
        id: 'ingest-entity-only',
        description: 'a changed entity alone counts as changed',
        input: {
          payloads: [
            firstLoad,
            {
              entities: {
                users: { u1: { id: 'u1', name: 'Ada L.' }, u2: bob }
              },
              result: 'u1'
            }
          ]
        },
        expected: {
          events: [
            { kind: 'ingest', bucketKeys: ['users'], changed: true },
            { kind: 'ingest', bucketKeys: ['users'], changed: true }
          ]
        }
      }
    ];

    test.for(ingestScenarios)('[$id] $description', ({ input, expected }) => {
      const mutationEvents: GraphAdapterMutationEvent[] = [];
      const adapter = createSeedGraphAdapter(createStore(), {
        onMutation: event => {
          mutationEvents.push(event);
        }
      });

      for (const payload of input.payloads) {
        adapter.ingestPayload(payload);
      }

      expect(mutationEvents).toEqual(expected.events);
    });
  });
});
