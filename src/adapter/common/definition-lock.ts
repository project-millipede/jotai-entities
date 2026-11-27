import type { RelationResolver } from './schema-relations';
import type { GraphStore } from './store-port';

/**
 * Wraps a store so that the definition of a bucket's schema is locked
 * before the first entity of that bucket is written.
 *
 * 1. Every write of entities goes through `writeEntities` of the store,
 *    whichever way it came in: `ingest`, `crud` or `relationOps`. Locking
 *    there covers all of them in one place.
 * 2. A bucket is locked once. The buckets this adapter has locked are
 *    remembered, so a later write does not look the schema up again.
 * 3. Locking comes before the write: when the write fails, the definition
 *    is locked all the same. That is the safe side, since a part of the
 *    write may have been stored.
 * 4. Reads, `removeEntity` and the result are passed through unchanged.
 * 5. A bucket the schema does not describe has nothing to lock. The input
 *    rules reject such a bucket before a write reaches the store.
 *
 * @param store - The store to wrap.
 * @param relationResolver - What the bound schema says about a bucket. It
 *   says which schema a bucket belongs to.
 * @returns A store that behaves like `store` and locks definitions on the
 *   way.
 *
 * @example
 * const locking = lockDefinitionsOnWrite(
 *   graphStore,
 *   createRelationResolver([post])
 * );
 * locking.writeEntities('posts', [{ id: 'p1', fields, lists }]);
 * // `post.lockDefinition()` was called, then the entity was written
 * post.define({ comments: [comment] });
 * // TypeError: Bucket "posts": its definition is locked, …
 */
export const lockDefinitionsOnWrite = (
  store: GraphStore,
  relationResolver: RelationResolver
): GraphStore => {
  const lockedBuckets = new Set<string>();

  return {
    ...store,
    writeEntities: (bucketKey, entities) => {
      if (!lockedBuckets.has(bucketKey)) {
        relationResolver(bucketKey)?.schema.lockDefinition();
        lockedBuckets.add(bucketKey);
      }

      store.writeEntities(bucketKey, entities);
    }
  };
};
