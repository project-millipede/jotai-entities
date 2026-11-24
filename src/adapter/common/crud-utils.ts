import type { MergeOptions } from '../../merge-v2';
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
  options?: MergeOptions;
};

export type CrudUpdateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  partial: Partial<TBuckets[K]> & EntityRecord;
  options?: MergeOptions;
};

export type CrudUpsertInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = CrudEntityRef<TBuckets, K> & {
  partial: Partial<TBuckets[K]> & EntityRecord;
  options?: MergeOptions;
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

const ensureIdImmutability = <TEntity extends EntityRecord>(
  id: string,
  input: Partial<TEntity> & EntityRecord,
  operation: string
): Partial<TEntity> & EntityRecord => {
  const candidateId = input.id;

  if (candidateId !== undefined && candidateId !== id) {
    throw new Error(
      `${operation}: id mismatch. Expected '${id}', received '${String(candidateId)}'.`
    );
  }

  if (candidateId === id) {
    return input;
  }

  return {
    ...input,
    id
  };
};

const toPatch = <
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
>(
  id: string,
  partial: Partial<TBuckets[K]> & EntityRecord,
  options: MergeOptions | undefined,
  operation: string
): Pick<EntityMergePatch<TBuckets, K>, 'partial' | 'options'> => {
  return {
    partial: ensureIdImmutability(id, partial, operation),
    options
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

      const patch = toPatch<TBuckets, typeof input.bucketKey>(
        input.id,
        input.entity,
        input.options,
        'create'
      );
      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: patch.partial,
        options: patch.options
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

      const patch = toPatch<TBuckets, typeof input.bucketKey>(
        input.id,
        input.partial,
        input.options,
        'update'
      );
      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: patch.partial,
        options: patch.options
      });

      return true;
    },

    upsert: input => {
      const created = !readAccess.getEntity(input.bucketKey, input.id);
      const patch = toPatch<TBuckets, typeof input.bucketKey>(
        input.id,
        input.partial,
        input.options,
        'upsert'
      );

      writeAccess.applyEntityMergePatch({
        bucketKey: input.bucketKey,
        id: input.id,
        partial: patch.partial,
        options: patch.options
      });

      return { created };
    },

    remove: input => {
      return writeAccess.deleteEntity(input);
    }
  };
};
