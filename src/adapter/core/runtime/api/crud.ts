/**
 * CRUD API for the graph adapter.
 *
 * Provides entity lifecycle operations: create, read, update, upsert, and remove.
 * Delegates to the shared CRUD utilities with runtime-specific read/write access.
 */

import {
  createCrudUtils,
  type EntityCrudUtils
} from '../../../common/crud-utils';
import type { EntityBucketMap } from '../../../common/types';
import type { ReadEntityFn, GraphAdapterWritePrimitives } from '../types';

const buildCrud = <TBuckets extends EntityBucketMap>(input: {
  readEntity: ReadEntityFn<TBuckets>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
}): EntityCrudUtils<TBuckets> => {
  const { readEntity, writePrimitives } = input;

  return createCrudUtils(
    {
      getEntity: (bucketKey, id) => readEntity({ bucketKey, id })
    },
    writePrimitives
  );
};

export { buildCrud };
