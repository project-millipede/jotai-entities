import type { EntityRecord } from './types';

/**
 * Store port: everything the graph rules need from a store, and nothing more.
 *
 * 1. The rules (`normalizer-core-adapter.ts`, `entity-store.ts`) are written
 *    against `GraphStore` and use no store library. A store binding
 *    (`jotai-graph-store.ts` today) implements it.
 * 2. The rules decide WHAT is written: which entity, which lists, which
 *    values. They know the schema, ids, relations and merging.
 * 3. The binding decides HOW a value is kept and made observable. It knows
 *    buckets, ids and list names as plain strings, not what they mean.
 * 4. Reference rule, which is what keeps rendering minimal: a value that did
 *    not change is passed with the SAME reference it was read with, and a
 *    binding replaces a stored value only when it gets a different reference.
 *
 * 5. An entity is kept as separate slices, each stored once: its own fields,
 *    and one list of ids per list relation. The whole entity record is never
 *    stored; a reader that wants it joins the slices.
 *
 * @example
 * // Append a comment id to posts/p1, using the port only.
 * const fields = store.readEntity('posts', 'p1');
 * // => { id: 'p1', title: 'Post 1' }
 * const lists = store.readEntityLists('posts', 'p1');
 * // => Map { 'comments' => ['c1'], 'meta.editors' => ['u1'] }
 *
 * const next = new Map(lists);
 * next.set('comments', ['c1', 'c2']);
 * store.writeEntity('posts', 'p1', fields, next);
 * // 'comments' is replaced. The fields and 'meta.editors' were passed with
 * // the references they were read with, so they are left alone and nobody
 * // reading them is notified.
 */

/**
 * The id lists kept next to one entity, by name.
 *
 * 1. To the rules a name is the path of a list relation (`comments`,
 *    `meta.editors`).
 * 2. To a binding it is only the name of a list.
 * 3. The order of the entries is the order the lists were first written in.
 *
 * @example
 * const lists: EntityLists = new Map([
 *   ['comments', ['c1', 'c2']],
 *   ['meta.editors', ['u1']]
 * ]);
 */
export type EntityLists = ReadonlyMap<string, string[]>;

/**
 * The operations a store has to offer the graph rules.
 *
 * 1. Entities are addressed by bucket key and id, lists by bucket key, id and
 *    list name.
 * 2. A write replaces a stored value only when the given reference differs
 *    from the stored one (see the reference rule at the top of this file).
 * 3. Reads return the stored references themselves, never copies of values.
 */
export type GraphStore = {
  /**
   * Reads the fields of one entity: its record without its lists.
   *
   * @param bucketKey - The bucket the entity belongs to, such as `posts`.
   * @param id - The id of the entity inside that bucket.
   * @returns The stored fields, or `undefined` when there is no such entity.
   *
   * @example
   * store.readEntity('posts', 'p1');
   * // => { id: 'p1', title: 'Post 1' }
   * store.readEntity('posts', 'missing');
   * // => undefined
   */
  readEntity: (bucketKey: string, id: string) => EntityRecord | undefined;

  /**
   * Stores one entity: its fields and its lists, in one write.
   *
   * 1. One write: a reader of the whole entity is notified once, and never
   *    sees the new fields next to the old lists or the other way round.
   * 2. `fields` is replaced only when it is a different reference from the
   *    stored one; so is each list.
   * 3. `lists` is the complete set: a new name is added, a stored name that
   *    is missing is dropped. The set of names counts as changed only when a
   *    name is added or dropped, or when no lists were written for this
   *    entity before.
   * 4. An entity that does not exist yet is created: it joins the end of its
   *    bucket's id order, and the bucket becomes known.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity inside that bucket.
   * @param fields - The entity's own fields.
   * @param lists - The complete set of lists the entity should have.
   * @returns Nothing.
   *
   * @example
   * // stored: fields F, lists Map { 'comments' => A, 'votes' => B }
   * store.writeEntity('posts', 'p1', F, new Map([['comments', A], ['tags', C]]));
   * // fields:     same reference F, untouched
   * // 'comments': same reference A, untouched
   * // 'tags':     new name, added
   * // 'votes':    missing, dropped
   *
   * @example
   * // posts holds p1 only.
   * store.writeEntity('posts', 'p2', { id: 'p2', title: 'Post 2' }, new Map());
   * // posts now holds p1 and p2, in that order.
   */
  writeEntity: (
    bucketKey: string,
    id: string,
    fields: EntityRecord,
    lists: EntityLists
  ) => void;

  /**
   * Removes one entity together with its lists.
   *
   * 1. The entity leaves its bucket's id order.
   * 2. A bucket that loses its last entity is no longer known.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity inside that bucket.
   * @returns `true` when an entity was removed, `false` when there was none.
   *
   * @example
   * store.removeEntity('posts', 'p1');      // => true
   * store.removeEntity('posts', 'p1');      // => false, already gone
   */
  removeEntity: (bucketKey: string, id: string) => boolean;

  /**
   * Reads the lists kept for one entity.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity inside that bucket.
   * @returns The lists by name; an empty map when lists were written and
   *   there are none; `undefined` when none were ever written for the entity.
   *
   * @example
   * store.readEntityLists('posts', 'p1');
   * // => Map { 'comments' => ['c1'] }
   * store.readEntityLists('posts', 'never-written');
   * // => undefined
   */
  readEntityLists: (bucketKey: string, id: string) => EntityLists | undefined;

  /**
   * Reads the `result` of the payload that was ingested last.
   *
   * @returns The stored result itself, not a copy; `undefined` when nothing
   *   was ingested yet.
   *
   * @example
   * store.readResult();
   * // => ['p1', 'p2']
   */
  readResult: () => unknown;

  /**
   * Stores the `result` of the payload that was ingested last.
   *
   * 1. The result is a slice like an entity or a list: a caller that finds
   *    the new result equal to the stored one does not write it, so the
   *    stored reference stays and nobody reading it is notified.
   *
   * @param result - The result as the payload carried it.
   * @returns Nothing.
   *
   * @example
   * store.writeResult(['p1', 'p2']);
   */
  writeResult: (result: unknown) => void;
};
