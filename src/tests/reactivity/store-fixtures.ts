import type { GraphAdapterHandle } from '../../adapter';

/**
 * Mutable counters used by reactivity tests.
 * Each field tracks how many notifications were observed for one subscribed atom.
 */
export type StoreNotificationCounts = {
  // Notifications for entity atom: posts/p1
  p1Entity: number;
  // Notifications for entity atom: posts/p2
  p2Entity: number;
  // Notifications for relation ids atom: posts/p1/comments
  p1Comments: number;
  // Notifications for entity atom: users/u1
  usersEntity: number;
  // Notifications for posts bucket order atom
  postsOrder: number;
  // Notifications for posts bucket size atom
  postsSize: number;
};

/**
 * Build a fresh counter object initialized to zero.
 */
export const createStoreNotificationCounts = (): StoreNotificationCounts => {
  return {
    // Start at 0 because no listener has fired yet.
    p1Entity: 0,
    // Start at 0 because no listener has fired yet.
    p2Entity: 0,
    // Start at 0 because no listener has fired yet.
    p1Comments: 0,
    // Start at 0 because no listener has fired yet.
    usersEntity: 0,
    // Start at 0 because no listener has fired yet.
    postsOrder: 0,
    // Start at 0 because no listener has fired yet.
    postsSize: 0
  };
};

/**
 * Subscribes to atoms used by notification-isolation assertions.
 *
 * Concrete example snapshot (after seed):
 * - posts/p1 entity: { id: 'p1', title: 'Post 1', comments: ['c1'] }
 * - posts/p2 entity: { id: 'p2', title: 'Post 2', comments: [] }
 * - users/u1 entity: { id: 'u1', name: 'Ada' }
 * - posts bucket order: ['p1', 'p2']
 * - posts bucket size: 2
 *
 * Returns:
 * - one cleanup function that unsubscribes every registered listener.
 */
export const subscribeTrackedStoreAtoms = (
  // Runtime gives access to selector factories and the underlying Jotai store.
  adapter: GraphAdapterHandle,
  // Shared mutable counters incremented by listener callbacks.
  counts: StoreNotificationCounts
): (() => void) => {
  // Reads the entity record for bucket "posts", id "p1".
  // Example read result: { id: 'p1', title: 'Post 1', comments: ['c1'] }.
  const p1EntityAtom = adapter.selectors.entityAtom('posts', 'p1');

  // Reads the entity record for bucket "posts", id "p2".
  // Example read result: { id: 'p2', title: 'Post 2', comments: [] }.
  const p2EntityAtom = adapter.selectors.entityAtom('posts', 'p2');

  /**
   * Reads relation ids at relation path "comments" for parent entity posts/p1.
   *
   * Arguments:
   * 1) "posts"    => bucket key
   * 2) "p1"       => parent entity id
   * 3) "comments" => relation path on that entity
   *
   * Example read:
   * - adapter.store.get(p1CommentsAtom) -> ['c1']
   *
   * Example after addRelationIds(['c2']):
   * - adapter.store.get(p1CommentsAtom) -> ['c1', 'c2']
   */
  const p1CommentsAtom = adapter.selectors.relationIdListAtom(
    'posts',
    'p1',
    'comments'
  );

  // Reads users/u1 entity.
  // Example read result: { id: 'u1', name: 'Ada' }.
  const usersEntityAtom = adapter.selectors.entityAtom('users', 'u1');

  // Reads stable order of ids for posts bucket.
  // Example read result: ['p1', 'p2'].
  const postsOrderAtom = adapter.selectors.bucketOrderAtom('posts');

  // Reads number of entities in posts bucket.
  // Example read result: 2.
  const postsSizeAtom = adapter.selectors.bucketSizeAtom('posts');

  /**
   * Register all listeners.
   *
   * `adapter.store.sub(atom, listener)` behavior:
   * - subscribes listener to that atom's value changes in this store,
   * - returns `unsubscribe` callback,
   * - listener fires only when that atom's value actually changes.
   */
  const unsubs = [
    // Subscribes to posts/p1 entity changes.
    // Fires for updates like: update posts/p1 title.
    // Does NOT fire for: update posts/p2 title.
    adapter.store.sub(p1EntityAtom, () => {
      counts.p1Entity += 1;
    }),

    // Subscribes to posts/p2 entity changes.
    // Fires for updates like: update posts/p2 title.
    adapter.store.sub(p2EntityAtom, () => {
      counts.p2Entity += 1;
    }),

    // Subscribes to posts/p1 comments relation-id array changes.
    // Fires for operations like add/remove relation ids on posts/p1/comments.
    adapter.store.sub(p1CommentsAtom, () => {
      counts.p1Comments += 1;
    }),

    // Subscribes to users/u1 entity changes.
    // Fires for updates like: update users/u1 name.
    adapter.store.sub(usersEntityAtom, () => {
      counts.usersEntity += 1;
    }),

    // Subscribes to posts bucket order changes.
    // Fires when entity membership/order changes (create/delete/reorder).
    adapter.store.sub(postsOrderAtom, () => {
      counts.postsOrder += 1;
    }),

    // Subscribes to posts bucket size changes.
    // Fires when count of entities in posts bucket changes.
    adapter.store.sub(postsSizeAtom, () => {
      counts.postsSize += 1;
    })
  ];

  // Return one cleanup function for the caller.
  return () => {
    // Run all unsubscribe callbacks to avoid leaking test subscriptions.
    for (const unsub of unsubs) {
      unsub();
    }
  };
};
