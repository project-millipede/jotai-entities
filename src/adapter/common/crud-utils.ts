import type {
  BucketKey,
  BucketRelationPath,
  DeleteEntityPatch,
  EntityBucketMap,
  EntityMergePatch,
  EntityRecord
} from './types';

export type CrudEntityRef<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
};

export type CrudCreateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  entity: Partial<TBuckets[K]> & EntityRecord;
};

export type CrudUpdateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  partial: Partial<TBuckets[K]> & EntityRecord;
};

export type CrudUpsertInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  partial: Partial<TBuckets[K]> & EntityRecord;
};

export type CrudDeleteInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = DeleteEntityPatch<TBuckets, K>;

export type CrudRelationInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  relationPath: BucketRelationPath<TBuckets, K>;
  ids: readonly string[];
};

type CrudReadAccess<TBuckets extends EntityBucketMap> = {
  getEntity: <K extends BucketKey<TBuckets>>(
    bucketKey: K,
    id: string
  ) => TBuckets[K] | undefined;
};

type CrudWriteAccess<TBuckets extends EntityBucketMap> = {
  applyEntityMergePatch: <K extends BucketKey<TBuckets>>(
    patch: EntityMergePatch<TBuckets, K>
  ) => void;
  deleteEntity: <K extends BucketKey<TBuckets>>(
    patch: DeleteEntityPatch<TBuckets, K>
  ) => boolean;
};

/**
 * The writes on single entities, and `read`.
 *
 * What a write answers is whether it was carried out:
 *
 * | Call     | Is carried out when       | Answer                         |
 * | -------- | ------------------------- | ------------------------------ |
 * | `create` | the entity does not exist | `true`, otherwise `false`      |
 * | `update` | the entity exists         | `true`, otherwise `false`      |
 * | `upsert` | always                    | `{ created }`: was it new      |
 * | `remove` | the entity exists         | `true`, otherwise `false`      |
 *
 * 1. `false` says the call was not carried out. Nothing was written.
 * 2. The answer does not say whether stored data changed. A write equal to
 *    what is stored is carried out and answers `true`; the entity keeps its
 *    reference and its atoms notify nobody.
 * 3. A call that breaks an input rule throws. It does not answer `false`.
 *
 * @example
 * // stored: posts/p1 = { id: 'p1', title: 'Hello' }
 * crud.update({ bucketKey: 'posts', id: 'p1', partial: { title: 'Hello' } });
 * // => true: carried out, and nothing changed
 * crud.update({ bucketKey: 'posts', id: 'p9', partial: { title: 'Hello' } });
 * // => false: posts/p9 does not exist
 * crud.upsert({ bucketKey: 'posts', id: 'p9', partial: { title: 'New' } });
 * // => { created: true }
 */
export type EntityCrudUtils<
  TBuckets extends EntityBucketMap = EntityBucketMap
> = {
  create: <K extends BucketKey<TBuckets>>(
    input: CrudCreateInput<TBuckets, K>
  ) => boolean;

  /**
   * Imperative snapshot read for one entity.
   *
   * Important:
   * - This does not register reactive Jotai dependencies.
   * - Use selector atoms for reactive reads in derived/UI paths.
   */
  read: <K extends BucketKey<TBuckets>>(
    input: CrudEntityRef<TBuckets, K>
  ) => TBuckets[K] | undefined;
  update: <K extends BucketKey<TBuckets>>(
    input: CrudUpdateInput<TBuckets, K>
  ) => boolean;
  upsert: <K extends BucketKey<TBuckets>>(
    input: CrudUpsertInput<TBuckets, K>
  ) => { created: boolean };
  remove: <K extends BucketKey<TBuckets>>(
    input: CrudDeleteInput<TBuckets, K>
  ) => boolean;
};

/**
 * The record a `crud` write stores: the record of the call, carrying the id
 * of the call.
 *
 * 1. A record without an `id` gets the id of the call. The caller does not
 *    have to repeat it inside the record.
 * 2. A record that already carries the id is passed on as it is, the same
 *    object.
 * 3. The record is not checked here. The entry point has checked that it
 *    carries no other id (`assertRecordId`) before it calls a write.
 *
 * @param id The id of the call (`input.id`).
 * @param input The record passed to `create`, `update` or `upsert`.
 * @returns The record, carrying `id`.
 *
 * @example
 * ensureIdImmutability('p1', { title: 'Hello' });
 * // { title: 'Hello', id: 'p1' }
 * ensureIdImmutability('p1', { id: 'p1', title: 'Hello' });
 * // the same object
 */
const ensureIdImmutability = <TEntity extends EntityRecord>(
  id: string,
  input: Partial<TEntity> & EntityRecord
): Partial<TEntity> & EntityRecord => {
  if (input.id === id) {
    return input;
  }

  return {
    ...input,
    id
  };
};

export const createCrudUtils = <TBuckets extends EntityBucketMap>(
  readAccess: CrudReadAccess<TBuckets>,
  writeAccess: CrudWriteAccess<TBuckets>
): EntityCrudUtils<TBuckets> => {
  return {
    create: input => {
      const existingEntity = readAccess.getEntity(input.bucketKey, input.id);
      if (existingEntity) {
        return false;
      }

      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: ensureIdImmutability(input.id, input.entity)
      });

      return true;
    },

    read: input => {
      return readAccess.getEntity(input.bucketKey, input.id);
    },

    update: input => {
      const existingEntity = readAccess.getEntity(input.bucketKey, input.id);
      if (!existingEntity) {
        return false;
      }

      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: ensureIdImmutability(input.id, input.partial)
      });

      return true;
    },

    upsert: input => {
      const created = !readAccess.getEntity(input.bucketKey, input.id);

      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: ensureIdImmutability(input.id, input.partial)
      });

      return { created };
    },

    remove: input => {
      return writeAccess.deleteEntity(input);
    }
  };
};
