import { describe, expect, test } from 'vitest';
import * as normalizerModule from '../../normalizer';
import { normalize, schema } from '../../normalizer';

/**
 * The same entity can appear more than once in one input. The copies are
 * merged, and the later copy wins:
 *
 * 1. A field the later copy holds replaces the stored value, a list of ids
 *    included.
 * 2. A field the later copy leaves out is kept.
 *
 * "Later" is the order in which copies are finished: siblings in the order
 * of the input, and a copy nested inside another copy before the outer one.
 */

type Vote = { id: string };

type Comment = {
  id: string;
  body?: string | null;
  pinned?: boolean;
  meta?: { likes?: number; flagged?: boolean };
  votes?: Vote[];
  comments?: Comment[];
};

const createCommentSchema = () => {
  const vote = schema<Vote>().entity('votes');

  return schema<Comment>()
    .entity('comments', { votes: [vote] })
    .define(self => ({ comments: [self] }));
};

/** Normalizes the comments and returns what is stored for `c1`. */
const normalizeC1 = (comments: Comment[]) => {
  const { entities } = normalize(comments, [createCommentSchema()]);
  const { c1 } = entities.comments;

  return c1;
};

describe('the same entity more than once in one input', () => {
  test('a list of ids in the later copy replaces the earlier one', () => {
    const c1 = normalizeC1([
      {
        id: 'c1',
        votes: [{ id: 'v1' }],
        comments: [{ id: 'c2' }]
      },
      {
        id: 'c1',
        votes: [{ id: 'v2' }],
        comments: [{ id: 'c3' }]
      }
    ]);

    // Not the union ['v1', 'v2']: the later copy states the whole list.
    expect(c1).toEqual({ id: 'c1', votes: ['v2'], comments: ['c3'] });
  });

  test('an empty list in the later copy empties the list', () => {
    const c1 = normalizeC1([
      { id: 'c1', votes: [{ id: 'v1' }] },
      { id: 'c1', votes: [] }
    ]);

    expect(c1).toEqual({ id: 'c1', votes: [] });
  });

  test('a field the later copy leaves out is kept', () => {
    const c1 = normalizeC1([
      { id: 'c1', body: 'first', pinned: true, votes: [{ id: 'v1' }] },
      { id: 'c1', body: 'edited' }
    ]);

    expect(c1).toEqual({
      id: 'c1',
      body: 'edited',
      pinned: true,
      votes: ['v1']
    });
  });

  test('null in the later copy is stored, undefined changes nothing', () => {
    const c1 = normalizeC1([
      { id: 'c1', body: 'first', pinned: true },
      { id: 'c1', body: null, pinned: undefined }
    ]);

    expect(c1).toEqual({ id: 'c1', body: null, pinned: true });
  });

  test('a plain nested object is merged field by field', () => {
    const c1 = normalizeC1([
      { id: 'c1', meta: { likes: 3, flagged: false } },
      { id: 'c1', meta: { likes: 4 } }
    ]);

    expect(c1).toEqual({ id: 'c1', meta: { likes: 4, flagged: false } });
  });

  test('three copies: each later one is merged onto the result so far', () => {
    const c1 = normalizeC1([
      { id: 'c1', body: 'one', votes: [{ id: 'v1' }] },
      { id: 'c1', pinned: true, votes: [{ id: 'v2' }] },
      { id: 'c1', body: 'three' }
    ]);

    expect(c1).toEqual({
      id: 'c1',
      body: 'three',
      pinned: true,
      votes: ['v2']
    });
  });

  test('a copy nested inside another copy is finished first, so the outer one wins', () => {
    const c1 = normalizeC1([
      {
        id: 'c1',
        body: 'outer',
        votes: [{ id: 'v1' }],
        comments: [
          {
            id: 'c2',
            // The reply points back at its parent with a short copy.
            comments: [{ id: 'c1', body: 'inner', votes: [] }]
          }
        ]
      }
    ]);

    expect(c1).toEqual({
      id: 'c1',
      body: 'outer',
      votes: ['v1'],
      comments: ['c2']
    });
  });

  test('a short copy that comes later and states a list overwrites the full one', () => {
    const c1 = normalizeC1([
      { id: 'c1', body: 'full', votes: [{ id: 'v1' }, { id: 'v2' }] },
      // A back-reference that should not restate the list must leave it out.
      { id: 'c1', votes: [] }
    ]);

    expect(c1).toEqual({ id: 'c1', body: 'full', votes: [] });
  });

  test('the rule cannot be changed for the whole process', () => {
    // There was a process-wide switch for it. It is gone: one rule, always.
    expect(Object.keys(normalizerModule)).not.toContain(
      'configureEntityMergeOptionsResolver'
    );
  });
});
