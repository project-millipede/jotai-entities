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
  AssertEntityRecordFn,
  AssertEntityRefFn,
  GraphAdapterWritePrimitives,
  ReadEntityFn
} from '../types';

/**
 * Builds the CRUD API of an adapter.
 *
 * 1. Every operation first checks the bucket key and id it was called with
 *    (`assertEntityRef`), and throws before anything is read or written.
 * 2. `create`, `update` and `upsert` then check their record
 *    (`assertEntityRecord`), also before anything is read. So a record that
 *    breaks a rule throws also where the call would otherwise answer `false`.
 * 3. The operations themselves are the shared CRUD utilities, reading through
 *    `readEntity` and writing through the write primitives.
 *
 * @param input - What the API is built from.
 * @param input.readEntity - Reads the current record of an entity.
 * @param input.writePrimitives - The write primitives of the adapter.
 * @param input.assertEntityRef - The check every operation runs first.
 * @param input.assertEntityRecord - The check of the record of a write.
 * @returns `create`, `read`, `update`, `upsert` and `remove`.
 *
 * @example
 * const crud = buildCrud({
 *   readEntity,
 *   writePrimitives,
 *   assertEntityRef,
 *   assertEntityRecord
 * });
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
  assertEntityRecord: AssertEntityRecordFn;
}): EntityCrudUtils<TBuckets> => {
  const { readEntity, writePrimitives, assertEntityRef, assertEntityRecord } =
    input;

  const crud = createCrudUtils<TBuckets>(
    {
      getEntity: (bucketKey, id) => readEntity({ bucketKey, id })
    },
    writePrimitives
  );

  return {
    create: createInput => {
      assertEntityRef(createInput.bucketKey, createInput.id);
      assertEntityRecord(
        createInput.bucketKey,
        createInput.id,
        createInput.entity
      );
      return crud.create(createInput);
    },
    read: readInput => {
      assertEntityRef(readInput.bucketKey, readInput.id);
      return crud.read(readInput);
    },
    update: updateInput => {
      assertEntityRef(updateInput.bucketKey, updateInput.id);
      assertEntityRecord(
        updateInput.bucketKey,
        updateInput.id,
        updateInput.partial
      );
      return crud.update(updateInput);
    },
    upsert: upsertInput => {
      assertEntityRef(upsertInput.bucketKey, upsertInput.id);
      assertEntityRecord(
        upsertInput.bucketKey,
        upsertInput.id,
        upsertInput.partial
      );
      return crud.upsert(upsertInput);
    },
    remove: removeInput => {
      assertEntityRef(removeInput.bucketKey, removeInput.id);
      return crud.remove(removeInput);
    }
  };
};

export { buildCrud };
