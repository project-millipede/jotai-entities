import type {
  BucketKey,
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

/**
 * A whole entity, as a write that can create one takes it: `create` and
 * `upsert`.
 *
 * 1. It is the whole stored entity. Where nothing is stored, there is
 *    nothing a part could be a part of. A field can be left out only where
 *    the entity type marks it optional.
 * 2. This is what lets a read hand the entity out under its type: a field
 *    the type requires is there, and a relation is an id or a list of ids.
 * 3. The `id` may be left out. It is taken from the call.
 * 4. A key the entity type does not have is refused by the type, when
 *    the entity is written out in the call. An object held in a variable
 *    is not checked for keys it has in addition: TypeScript checks extra
 *    keys only on an object written out in place.
 * 5. The type is two parts joined:
 *    a. `Omit<TBuckets[K], 'id'>`: every field but the id, as the entity
 *       type states it.
 *    b. `Partial<TBuckets[K]>`: the id may be given, with its type. A part
 *       is also what a write takes (`EntityMergePatch`), so the compiler
 *       sees that the entity can be handed on to it.
 *
 * Type parameters:
 * - `TBuckets`: the bucket map
 * - `K`: the name of the bucket
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments', { author: user });
 * const { graph } = createGraphAdapter({ store, schema: [comment] });
 *
 * // A comment is stored as { id: string; body: string; author: string }.
 * graph.crud.create({
 *   bucketKey: 'comments',
 *   id: 'c3',
 *   entity: { body: 'third', author: 'u1' }
 * });
 * // => true; comments/c3 = { id: 'c3', body: 'third', author: 'u1' }
 *
 * graph.crud.create({
 *   bucketKey: 'comments',
 *   id: 'c4',
 *   entity: { body: 'fourth' }
 * });
 * // refused by the type: Property 'author' is missing
 */
type WholeEntity<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> = Omit<TBuckets[K], 'id'> & Partial<TBuckets[K]>;

/**
 * What `crud.create` is called with: the bucket and the id of the new
 * entity, and the entity itself, whole (`WholeEntity`).
 *
 * 1. A create stores an entity that is not stored yet. There is nothing a
 *    part could be a part of, so it asks for the whole entity.
 * 2. When the entity is stored already, nothing is written and the answer
 *    is `false`.
 * 3. To write over an entity that is stored, use `upsert`. To write a part
 *    of it, use `update`.
 * 4. The input is one per bucket. A bucket name that can be one of several
 *    buckets, such as a `'comments' | 'users'` variable, is held against
 *    each of them: the entity has to be whole for every bucket the name
 *    can be.
 *
 * @example
 * // After the example of `WholeEntity`: comments/c3 is stored.
 * graph.crud.create({
 *   bucketKey: 'comments',
 *   id: 'c3',
 *   entity: { body: 'third, again', author: 'u1' }
 * });
 * // => false
 * //    comments/c3 = { id: 'c3', body: 'third', author: 'u1' }, as before
 *
 * declare const key: 'comments' | 'users';
 * graph.crud.create({ bucketKey: key, id: 'c5', entity: { body: 'fifth' } });
 * // refused by the type: { body } is neither a whole comment nor a whole user
 */
export type CrudCreateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    entity: WholeEntity<TBuckets, Bucket>;
  };
}[K];

/**
 * What `crud.update` is called with: the bucket and the id of a stored
 * entity, and a part of it.
 *
 * 1. Any field may be left out. The fields of the call are written over
 *    the stored ones.
 * 2. When the entity is not stored, nothing is written and the answer is
 *    `false`.
 * 3. The input is one per bucket, as for `create`. Under a bucket name
 *    that can be one of several buckets, the part may hold only fields
 *    that each of those buckets has.
 * 4. A key the entity type does not have is refused by the type, when
 *    the part is written out in the call. A part held in a variable is
 *    not checked for keys it has in addition: TypeScript checks extra
 *    keys only on an object written out in place.
 *
 * @example
 * // After the example of `WholeEntity`: comments/c3 is stored.
 * graph.crud.update({
 *   bucketKey: 'comments',
 *   id: 'c3',
 *   partial: { body: 'edited' }
 * });
 * // => true; comments/c3 = { id: 'c3', body: 'edited', author: 'u1' }
 *
 * declare const key: 'comments' | 'users';
 * graph.crud.update({ bucketKey: key, id: 'c3', partial: { body: 'edited' } });
 * // refused by the type: a user has no body
 */
export type CrudUpdateInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    partial: Partial<TBuckets[Bucket]>;
  };
}[K];

/**
 * What `crud.upsert` is called with: the bucket and the id of the entity,
 * and the entity itself, whole (`WholeEntity`).
 *
 * 1. An upsert creates the entity when it is not stored, so it asks for
 *    what `create` asks for.
 * 2. When the entity is stored, the fields of the call are written over the
 *    stored ones, and a list relation is replaced as a whole. A field the
 *    entity type marks optional and the call leaves out is kept.
 * 3. To write a part of an entity that is stored, use `update`.
 *
 * @example
 * // After the example of `WholeEntity`: comments/c3 is stored.
 * graph.crud.upsert({
 *   bucketKey: 'comments',
 *   id: 'c3',
 *   partial: { body: 'third, edited', author: 'u1' }
 * });
 * // => { created: false }
 * //    comments/c3 = { id: 'c3', body: 'third, edited', author: 'u1' }
 */
export type CrudUpsertInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  [Bucket in K]: CrudEntityRef<TBuckets, Bucket> & {
    partial: WholeEntity<TBuckets, Bucket>;
  };
}[K];

export type CrudDeleteInput<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = DeleteEntityPatch<TBuckets, K>;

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
 * 4. The record comes back under the type it came in with: the whole entity
 *    of `create` and `upsert`, the part of `update`.
 *
 * Type parameters:
 * - `TRecord`: the type of the record of the call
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
const ensureIdImmutability = <TRecord extends EntityRecord>(
  id: string,
  input: TRecord
): TRecord => {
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
