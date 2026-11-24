/**
 * Query API for the graph adapter.
 *
 * Provides imperative snapshot read operations for buckets, entities, and relation IDs.
 * Returns plain values (not atoms) for use in non-reactive contexts.
 */

import type { BucketRelationPath } from '../../../common/types';
import type {
  GraphBucketMap,
  GraphBucketKey,
  GraphAdapterQueryApi
} from '../../types';
import type { ReadEntityFn, ReadRelationIdsFn, RuntimeView } from '../types';

type BucketQueryHandle<
  TMap extends GraphBucketMap,
  K extends GraphBucketKey<TMap> = GraphBucketKey<TMap>
> = {
  entityRecord: (id: string) => TMap[K] | undefined;
  relationIdList: (
    id: string,
    relationPath: BucketRelationPath<TMap, K>
  ) => string[];
  idList: () => string[];
};

const buildQuery = <TBuckets extends GraphBucketMap, TResult>(input: {
  runtime: RuntimeView<TBuckets, TResult>;
  readEntity: ReadEntityFn<TBuckets>;
  readRelationIds: ReadRelationIdsFn<TBuckets>;
}): GraphAdapterQueryApi<TBuckets, TResult> => {
  const { runtime, readEntity, readRelationIds } = input;

  const bucketQueryCache: Partial<{
    [K in GraphBucketKey<TBuckets>]: BucketQueryHandle<TBuckets, K>;
  }> = {};

  const getBucketQuery = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K
  ): BucketQueryHandle<TBuckets, K> => {
    /**
     * Strategy:
     * Cache one query-handle object per bucket key. Without this, every
     * query.bucket(...) call allocates a fresh wrapper object and closures.
     */
    const cachedBucketQuery = bucketQueryCache[bucketKey];
    if (cachedBucketQuery) {
      return cachedBucketQuery;
    }

    const bucketQuery: BucketQueryHandle<TBuckets, K> = {
      entityRecord: id => {
        return readEntity({ bucketKey, id });
      },
      relationIdList: (id, relationPath) => {
        return readRelationIds({ bucketKey, id, relationPath });
      },
      idList: () => {
        return [
          ...runtime.store.get(runtime.selectors.orderAtom(bucketKey))
        ];
      }
    };

    bucketQueryCache[bucketKey] = bucketQuery;
    return bucketQuery;
  };

  const query: GraphAdapterQueryApi<TBuckets, TResult> = {
    /**
     * Stable per-bucket query-handle identity:
     * repeated query.bucket('posts') calls return the same wrapper object.
     *
     * This avoids per-call closure/object allocation churn in hot paths and
     * makes identity-sensitive consumer caching/comparisons deterministic.
     */
    bucket: bucketKey => getBucketQuery(bucketKey),
    result: () => runtime.store.get(runtime.resultAtom)
  };

  return query;
};

export { buildQuery };
export type { BucketQueryHandle };
