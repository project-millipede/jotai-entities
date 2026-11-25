import { describe, expect, expectTypeOf, test } from 'vitest';
import { mergeEntityRecord, type MergeOptions } from '../../merge-v2';
import { dedupeStringArray } from '../../utils/string-array';

/**
 * A field merged as an id list (`fieldPolicies: { path: true }`) holds strings
 * only. A value that is not a string is not dropped from the list: the merge
 * throws, so the caller learns about it.
 */

const idListOptions: MergeOptions = {
  fieldPolicies: {
    comments: true,
    'relations.friends': true
  }
};

type RejectedScenario = {
  id: string;
  existing: Record<string, unknown>;
  incoming: Record<string, unknown>;
  message: string;
};

describe('id lists in the merge engine', () => {
  const rejected: RejectedScenario[] = [
    {
      id: 'incoming list holds a number',
      existing: { id: 'p1', comments: ['c1'] },
      incoming: { comments: ['c2', 3] },
      message:
        'Field "comments": an id list must hold strings only, got number at index 1.'
    },
    {
      id: 'add holds null',
      existing: { id: 'p1', comments: ['c1'] },
      incoming: { comments: { add: [null] } },
      message:
        'Field "comments": an id list must hold strings only, got null at index 0.'
    },
    {
      id: 'remove holds an object',
      existing: { id: 'p1', comments: ['c1'] },
      incoming: { comments: { remove: ['c1', { id: 'c2' }] } },
      message:
        'Field "comments": an id list must hold strings only, got object at index 1.'
    },
    {
      id: 'stored list holds a number',
      existing: { id: 'p1', comments: ['c1', 'c2', 3] },
      incoming: { comments: { add: ['c4'] } },
      message:
        'Field "comments": an id list must hold strings only, got number at index 2.'
    },
    {
      id: 'nested path',
      existing: { id: 'u1', relations: { friends: ['u2'] } },
      incoming: { relations: { friends: [true] } },
      message:
        'Field "relations.friends": an id list must hold strings only, got boolean at index 0.'
    }
  ];

  test.for(rejected)(
    '[$id] is rejected with a TypeError',
    ({ existing, incoming, message }) => {
      expect(() =>
        mergeEntityRecord(existing, incoming, idListOptions)
      ).toThrow(new TypeError(message));
    }
  );

  test('a rejected merge leaves the existing record as it was', () => {
    const existing: Record<string, unknown> = {
      id: 'p1',
      title: 'Post 1',
      comments: ['c1']
    };
    const incoming: Record<string, unknown> = {
      title: 'changed',
      comments: ['c2', 3]
    };
    const snapshot = structuredClone(existing);

    expect(() => mergeEntityRecord(existing, incoming, idListOptions)).toThrow(
      TypeError
    );

    expect(existing).toEqual(snapshot);
  });

  test('duplicates are still removed, first occurrence kept', () => {
    const existing: Record<string, unknown> = {
      id: 'p1',
      comments: ['c1', 'c1', 'c2']
    };
    const incoming: Record<string, unknown> = {
      comments: { add: ['c3', 'c2', 'c3'] }
    };
    const merged = mergeEntityRecord(existing, incoming, idListOptions);

    expect(merged).toEqual({ id: 'p1', comments: ['c1', 'c2', 'c3'] });
  });

  test('a field that is not merged as an id list may hold anything', () => {
    const existing: Record<string, unknown> = { id: 'p1', scores: [1, 1, 2] };
    const incoming: Record<string, unknown> = { scores: [3, 3, 'x', null] };
    const merged = mergeEntityRecord(existing, incoming);

    // Plain data: replaced as given, nothing dropped, nothing thrown.
    expect(merged).toEqual({ id: 'p1', scores: [3, 3, 'x', null] });
  });
});

describe('dedupeStringArray', () => {
  test('removes duplicates and keeps the first occurrence', () => {
    expect(dedupeStringArray(['a', 'b', 'a', 'c', 'b'])).toEqual([
      'a',
      'b',
      'c'
    ]);
  });

  test('takes strings only, so checking the values is up to the caller', () => {
    expectTypeOf(dedupeStringArray)
      .parameter(0)
      .toEqualTypeOf<ReadonlyArray<string>>();
  });
});
