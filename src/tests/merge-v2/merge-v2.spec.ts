import { describe, expect, test } from 'vitest';
import { mergeEntityRecord, type MergeOptions } from '../../merge-v2';
import type { TestScenario } from '../shared/types';

type MergeScenarioInput = {
  existing: Record<string, unknown>;
  incoming: Record<string, unknown>;
  options?: MergeOptions;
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
    if (!cursor || typeof cursor !== 'object') {
      return undefined;
    }

    cursor = (cursor as Record<string, unknown>)[key];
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
      id: 'incoming-adds-new-keys',
      description: 'incoming can add missing keys by default',
      input: {
        existing: {
          id: 'u1',
          marker: 'A'
        },
        incoming: {
          marker: 'B',
          contactList: { id: 'c1' }
        }
      },
      expected: {
        merged: {
          id: 'u1',
          marker: 'B',
          contactList: { id: 'c1' }
        }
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
    },
    {
      id: 'id-assigned-when-missing',
      description: 'incoming id is accepted when existing id is missing',
      input: {
        existing: {
          marker: 'A'
        },
        incoming: {
          id: 'u2',
          marker: 'B'
        }
      },
      expected: {
        merged: {
          marker: 'B',
          id: 'u2'
        }
      }
    },
    {
      id: 'array-scalar-replacement',
      description: 'non-relation arrays are treated as scalars and replaced',
      input: {
        existing: {
          id: 'u1',
          friends: ['u2', 'u3']
        },
        incoming: {
          friends: ['u3', 'u4', 'u2', 'u5']
        }
      },
      expected: {
        merged: {
          id: 'u1',
          friends: ['u3', 'u4', 'u2', 'u5']
        }
      }
    },
    {
      id: 'relation-ops-remove-then-add',
      description: 'idArrayOps uses remove-first then deduped add semantics',
      input: {
        existing: {
          id: 'p1',
          comments: ['c1', 'c2', 'c3']
        },
        incoming: {
          comments: {
            remove: ['c2', 'missing'],
            add: ['c3', 'c4', 'c5']
          }
        },
        options: {
          fieldPolicies: {
            comments: true
          }
        }
      },
      expected: {
        merged: {
          id: 'p1',
          comments: ['c1', 'c3', 'c4', 'c5']
        }
      }
    },
    {
      id: 'relation-ops-invalid-object-shape',
      description:
        'idArrayOps ignores operation objects when add/remove are not arrays',
      input: {
        existing: {
          id: 'p1',
          comments: ['c1']
        },
        incoming: {
          comments: {
            add: 'c2'
          }
        },
        options: {
          fieldPolicies: {
            comments: true
          }
        }
      },
      expected: {
        merged: {
          id: 'p1',
          comments: ['c1']
        },
        sameReferenceAsExisting: true
      }
    },
    {
      id: 'relation-ops-string-array-as-add',
      description: 'in idArrayOps mode incoming string[] is interpreted as add list',
      input: {
        existing: {
          id: 'u1',
          friends: ['u2', 'u3']
        },
        incoming: {
          friends: ['u3', 'u4']
        },
        options: {
          fieldPolicies: {
            friends: true
          }
        }
      },
      expected: {
        merged: {
          id: 'u1',
          friends: ['u2', 'u3', 'u4']
        }
      }
    },
    {
      id: 'relation-ops-dotted-path',
      description: 'dotted path policy enables relation operations for nested fields',
      input: {
        existing: {
          id: 'u1',
          profile: {
            firstName: 'Ada'
          },
          relations: {
            friends: ['u2', 'u3']
          }
        },
        incoming: {
          relations: {
            friends: {
              remove: ['u2'],
              add: ['u3', 'u4']
            }
          }
        },
        options: {
          fieldPolicies: {
            'relations.friends': true
          }
        }
      },
      expected: {
        merged: {
          id: 'u1',
          profile: {
            firstName: 'Ada'
          },
          relations: {
            friends: ['u3', 'u4']
          }
        }
      }
    }
  ];

  test.for(scenarios)('[$id] $description', ({ input, expected }) => {
    const merged = mergeEntityRecord(input.existing, input.incoming, input.options);

    expect(merged).toEqual(expected.merged);

    if (expected.sameReferenceAsExisting === true) {
      expect(merged).toBe(input.existing);
    }

    for (const path of expected.sameReferencePaths ?? []) {
      expect(readPath(merged, path)).toBe(readPath(input.existing, path));
    }
  });
});
