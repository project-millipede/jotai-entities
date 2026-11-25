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
import type {
  AssertEntityRefFn,
  GraphAdapterWritePrimitives,
  ReadEntityFn
} from '../types';

/**
 * Builds the CRUD API of an adapter.
 *
 * 1. Every operation first checks the bucket key and id it was called with
 *    (`assertEntityRef`), and throws before anything is read or written.
 * 2. The operations themselves are the shared CRUD utilities, reading through
 *    `readEntity` and writing through the write primitives.
 *
 * @param input - What the API is built from.
 * @param input.readEntity - Reads the current record of an entity.
 * @param input.writePrimitives - The write primitives of the adapter.
 * @param input.assertEntityRef - The check every operation runs first.
 * @returns `create`, `read`, `update`, `upsert` and `remove`.
 *
 * @example
 * const crud = buildCrud({ readEntity, writePrimitives, assertEntityRef });
 *
 * crud.update({ bucketKey: 'posts', id: 'p1', partial: { title: 'New' } });
 * // => true
 * crud.update({ bucketKey: 'posts', id: '', partial: { title: 'New' } });
 * // TypeError: Entity "posts": the id must not be an empty string.
 */
const buildCrud = <TBuckets extends EntityBucketMap>(input: {
  readEntity: ReadEntityFn<TBuckets>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
  assertEntityRef: AssertEntityRefFn;
}): EntityCrudUtils<TBuckets> => {
  const { readEntity, writePrimitives, assertEntityRef } = input;

  const crud = createCrudUtils<TBuckets>(
    {
      getEntity: (bucketKey, id) => readEntity({ bucketKey, id })
    },
    writePrimitives
  );

  return {
    create: createInput => {
      assertEntityRef(createInput.bucketKey, createInput.id);
      return crud.create(createInput);
    },
    read: readInput => {
      assertEntityRef(readInput.bucketKey, readInput.id);
      return crud.read(readInput);
    },
    update: updateInput => {
      assertEntityRef(updateInput.bucketKey, updateInput.id);
      return crud.update(updateInput);
    },
    upsert: upsertInput => {
      assertEntityRef(upsertInput.bucketKey, upsertInput.id);
      return crud.upsert(upsertInput);
    },
    remove: removeInput => {
      assertEntityRef(removeInput.bucketKey, removeInput.id);
      return crud.remove(removeInput);
    }
  };
};

export { buildCrud };
