import { afterEach, describe, expect, test } from 'vitest';
import {
  configureEntityMergeOptionsResolver,
  normalize,
  schema
} from '../../normalizer';
import type { TestScenario } from '../shared/types';

type Vote = {
  id: string;
};

type Comment = {
  id: string;
  votes: Vote[];
  comments: Comment[];
};

type EntityMergeScenarioInput = {
  configureResolver?: () => void;
};

type EntityMergeScenarioExpected = {
  votes: string[];
  comments: string[];
};

const createCommentEntitySchema = () => {
  const voteEntity = schema<Vote>().entity('votes');
  return schema<Comment>()
    .entity('comments', {
      votes: [voteEntity]
    })
    .define(self => ({
      comments: [self]
    }));
};

const createDuplicatedCommentInput = () => {
  return [
    {
      id: 'c1',
      votes: [{ id: 'v1' }],
      comments: [{ id: 'c2', votes: [], comments: [] }]
    },
    {
      id: 'c1',
      votes: [{ id: 'v2' }],
      comments: [{ id: 'c3', votes: [], comments: [] }]
    }
  ];
};

describe('entity-v2 inferred merge options', () => {
  afterEach(() => {
    configureEntityMergeOptionsResolver(undefined);
  });

  const scenarios: TestScenario<
    EntityMergeScenarioInput,
    EntityMergeScenarioExpected
  >[] = [
    {
      id: 'inferred-relation-paths',
      description: 'entity schema inference enables relation id-array operations',
      input: {},
      expected: {
        votes: ['v1', 'v2'],
        comments: ['c2', 'c3']
      }
    },
    {
      id: 'resolver-override-comments-path',
      description:
        'application resolver can override inferred relation policy for a specific path',
      input: {
        configureResolver: () => {
          configureEntityMergeOptionsResolver(entityKey => {
            if (entityKey !== 'comments') {
              return undefined;
            }

            return {
              fieldPolicies: {
                comments: false
              }
            };
          });
        }
      },
      expected: {
        votes: ['v1', 'v2'],
        comments: ['c3']
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    input.configureResolver?.();

    const commentEntity = createCommentEntitySchema();
    const normalized = normalize(createDuplicatedCommentInput(), [commentEntity]);
    const merged = normalized.entities.comments['c1'] as Record<string, unknown>;

    expect(merged.votes).toEqual(expected.votes);
    expect(merged.comments).toEqual(expected.comments);
  });
});
