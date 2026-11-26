import { describe, expect, expectTypeOf, test } from 'vitest';
import { mergeEntityRecord } from '../../merge-v2';
import { dedupeStringArray } from '../../utils/string-array';

describe('lists in the merge engine', () => {
  test('a list is replaced as given, whatever it holds', () => {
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
