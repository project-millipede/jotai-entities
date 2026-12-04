import { describe, expect, test } from 'vitest';
import { normalize, schema } from '../../normalizer';

/**
 * An id is a non-empty string. One function decides that, `assertEntityId`,
 * and `normalize` goes through it for every entity.
 */

type User = { id: string; name: string };

describe('entity ids', () => {
  test('normalize rejects an entity whose id is the empty string', () => {
    const user = schema<User>().entity('users');

    expect(() => normalize([{ id: '', name: 'Ada' }], [user])).toThrow(
      new TypeError('Entity "users": the id must not be an empty string.')
    );
  });
});
