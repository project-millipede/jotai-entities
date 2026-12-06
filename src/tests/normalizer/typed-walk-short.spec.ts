import { describe, expect, test } from 'vitest';
import { listOf, schema } from '../../normalizer/typed-walk';

describe('typed walk: a schema that points at itself, in the short form', () => {
  test('a relation that does not fit the declared type is refused at the call', () => {
    type Thread = { id: string; replies?: Thread[] };
    const calls = () => {
      // Fits: a list of threads where a list of threads is declared.
      schema<Thread>().entityWithSelf('threads', {}, self => ({ replies: listOf(self) }));
      // @ts-expect-error One thread where a list of threads is declared.
      schema<Thread>().entityWithSelf('threads', {}, self => ({ replies: self }));
    };

    expect(calls).toBeTypeOf('function');
  });
});
