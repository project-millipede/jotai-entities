import { describe, expect, test } from 'vitest';
import { normalize, schema } from '../../normalizer';
import { assertEntityId } from '../../normalizer/utils';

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

  test('one empty id among valid ones fails the whole call', () => {
    const user = schema<User>().entity('users');
    const users: User[] = [
      { id: 'u1', name: 'Ada' },
      { id: '', name: 'Grace' }
    ];

    // The error leaves through `normalize`: no partial result is handed out.
    expect(() => normalize(users, [user])).toThrow(
      new TypeError('Entity "users": the id must not be an empty string.')
    );
  });

  test('a string with content is an id, whatever the content', () => {
    const user = schema<User>().entity('users');
    const users: User[] = [
      { id: ' ', name: 'space' },
      { id: '0', name: 'zero' },
      { id: 'a:b', name: 'colon' }
    ];

    expect(normalize(users, [user]).result).toEqual([' ', '0', 'a:b']);
  });

  const rejected: { value: unknown; message: string }[] = [
    {
      value: 7,
      message: 'Entity "users": the id must be a string, got number.'
    },
    {
      value: null,
      message: 'Entity "users": the id must be a string, got null.'
    },
    {
      value: undefined,
      message: 'Entity "users": the id must be a string, got undefined.'
    },
    {
      value: ['u1'],
      message: 'Entity "users": the id must be a string, got object.'
    },
    {
      value: '',
      message: 'Entity "users": the id must not be an empty string.'
    }
  ];

  test.for(rejected)('assertEntityId rejects $value', ({ value, message }) => {
    expect(() => assertEntityId('users', value)).toThrow(
      new TypeError(message)
    );
  });

  test('assertEntityId accepts a string with content', () => {
    expect(() => assertEntityId('users', 'u1')).not.toThrow();
  });
});
