
/**
 * Canonical normalized graph seed used across adapter/reactivity tests.
 *
 * A fresh object is created for every call so tests cannot share mutable
 * references through seed data.
 */
export const createGraphSeedPayload = () => {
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
