import type { GraphNormalizedPayload } from '../../adapter';

/**
 * Canonical normalized graph seed used across adapter/reactivity tests.
 *
 * A fresh object is created for every call so tests cannot share mutable
 * references through seed data.
 */
export const createGraphSeedPayload = (): GraphNormalizedPayload => {
  return {
    entities: {
      posts: {
        p1: { id: 'p1', title: 'Post 1', comments: ['c1'] },
        p2: { id: 'p2', title: 'Post 2', comments: [] }
      },
      comments: {
        c1: { id: 'c1', body: 'first' },
        c2: { id: 'c2', body: 'second' }
      },
      users: {
        u1: { id: 'u1', name: 'Ada' }
      }
    },
    result: 'p1'
  };
};

/**
 * Derived baseline expectations sourced from the same canonical seed payload.
 */
export const getGraphSeedBaseline = () => {
  const seed = createGraphSeedPayload();
  const postsBucket = seed.entities.posts ?? {};
  const p1 = postsBucket.p1 as
    | {
        title?: unknown;
        comments?: unknown;
      }
    | undefined;

  return {
    postsOrder: Object.keys(postsBucket),
    postsSize: Object.keys(postsBucket).length,
    p1Title: (p1?.title as string | undefined) ?? undefined,
    p1CommentIds: Array.isArray(p1?.comments)
      ? (p1?.comments as string[])
      : ([] as string[])
  };
};
