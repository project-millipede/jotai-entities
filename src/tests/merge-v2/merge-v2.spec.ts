import { describe, expect, test } from 'vitest';
import { mergeEntityRecord } from '../../merge-v2';
import type { TestScenario } from '../shared/types';
import { isRecord } from '../../utils/guards';

type MergeScenarioInput = {
  existing: Record<string, unknown>;
  incoming: Record<string, unknown>;
};

type MergeScenarioExpected = {
  merged: Record<string, unknown>;
  sameReferenceAsExisting?: boolean;
  sameReferencePaths?: readonly string[];
};

const readPath = (record: Record<string, unknown>, path: string): unknown => {
  const keys = path.split('.');
  let cursor: unknown = record;

  for (const key of keys) {
    if (!isRecord(cursor)) {
      return undefined;
    }

    cursor = cursor[key];
  }

  return cursor;
};

describe('merge-v2 mergeEntityRecord', () => {
  const scenarios: TestScenario<MergeScenarioInput, MergeScenarioExpected>[] = [
    {
      id: 'idempotent-reference-preservation',
      description:
        'no effective change keeps top-level and nested object references stable',
      input: {
        existing: {
          id: 'u1',
          profile: {
            firstName: 'Ada',
            lastName: 'Lovelace'
          }
        },
        incoming: {
          id: 'u1',
          profile: {
            firstName: 'Ada'
          }
        }
      },
      expected: {
        merged: {
          id: 'u1',
          profile: {
            firstName: 'Ada',
            lastName: 'Lovelace'
          }
        },
        sameReferenceAsExisting: true,
        sameReferencePaths: ['profile']
      }
    },
    {
      id: 'id-immutability-existing',
      description: 'existing id values remain immutable at root and nested paths',
      input: {
        existing: {
          id: 'u1',
          marker: 'A',
          nested: {
            id: 'n1',
            value: 1
          }
        },
        incoming: {
          id: 'u2',
          marker: 'B',
          nested: {
            id: 'n2',
            value: 2
          }
        }
      },
      expected: {
        merged: {
          id: 'u1',
          marker: 'B',
          nested: {
            id: 'n1',
            value: 2
          }
        }
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const merged = mergeEntityRecord(input.existing, input.incoming);

    expect(merged).toEqual(expected.merged);

    if (expected.sameReferenceAsExisting === true) {
      expect(merged).toBe(input.existing);
    }

    for (const path of expected.sameReferencePaths ?? []) {
      expect(readPath(merged, path)).toBe(readPath(input.existing, path));
    }
  });
});
