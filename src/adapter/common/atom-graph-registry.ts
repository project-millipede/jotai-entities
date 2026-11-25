import {
  atom,
  type Atom,
  type Getter,
  type PrimitiveAtom,
  type Setter
} from 'jotai/vanilla';
import type { EntityRecord } from './types';

/**
 * What the registry functions need to read and write atoms.
 *
 * 1. A Jotai store has both, so a store can be passed as it is.
 * 2. So can the `get` and `set` a write atom receives. Everything written
 *    through those belongs to one write: readers are notified once, when it
 *    is complete.
 *
 * @example
 * removeEntity(store, registry, 'posts', 'p1');
 *
 * const writeAtom = atom(null, (get, set) => {
 *   removeEntity({ get, set }, registry, 'posts', 'p1');
 * });
 */
export type AtomAccess = {
  get: Getter;
  set: Setter;
};

/**
 * The atom of one entity's own fields: its record without its lists. Each
 * list has its own atom (`RelationIdsAtom`); the whole record is derived
 * from both and stored nowhere.
 */
export type EntityAtom = PrimitiveAtom<EntityRecord>;
export type RelationIdsAtom = PrimitiveAtom<string[]>;
export type EntityRelationMap = Map<string, RelationIdsAtom>;

/**
 * The atoms of one entity.
 *
 * 1. `fieldsAtom` holds the entity's own fields.
 * 2. `listsAtom` holds a map from list path to the atom of that list's ids.
 *    The map is replaced only when a list is added or dropped; a change of
 *    ids sets the list's own atom.
 *
 * @example
 * // posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1'] }
 * // fieldsAtom → { id: 'p1', title: 'Post 1' }
 * // listsAtom  → Map { 'comments' => atom(['c1']) }
 */
export type EntityAtoms = {
  fieldsAtom: EntityAtom;
  listsAtom: PrimitiveAtom<EntityRelationMap>;
};

/**
 * The entities of one bucket: a map from id to the atoms of that entity.
 *
 * 1. The order of the entries is the order the entities were added in. It is
 *    the bucket's id order.
 * 2. The map is never changed in place. Adding or removing an entity puts a
 *    new map into the bucket's atom.
 */
export type BucketEntities = ReadonlyMap<string, EntityAtoms>;

/** The atom of one bucket. */
export type BucketAtom = PrimitiveAtom<BucketEntities>;

/**
 * The buckets that hold at least one entity: a map from bucket key to the
 * bucket's atom, in the order the buckets first got an entity.
 */
export type Buckets = ReadonlyMap<string, BucketAtom>;

/**
 * Everything an adapter keeps hold of: two atoms.
 *
 * 1. `bucketsAtom` is the root of all data. Every data atom is reached from
 *    it through the store: root → bucket → entity → fields and lists.
 * 2. `rootResultAtom` holds the result of the payload ingested last.
 * 3. There is no table from a bucket and an id to an atom. The store is the
 *    only place the data atoms live, so an entity that is taken out of its
 *    bucket's map, and that nobody else holds, can be given up.
 *
 * @example
 * // After posts/p1 and posts/p2 were written:
 * // bucketsAtom → Map {
 * //   'posts' => atom(Map {
 * //     'p1' => { fieldsAtom, listsAtom },
 * //     'p2' => { fieldsAtom, listsAtom }
 * //   })
 * // }
 */
export type AdapterRegistry = {
  bucketsAtom: PrimitiveAtom<Buckets>;
  rootResultAtom: PrimitiveAtom<unknown>;
};

/**
 * Creates an empty registry for one adapter.
 *
 * @returns A registry that holds no bucket and no result.
 *
 * @example
 * const registry = createAdapterRegistry();
 *
 * store.get(registry.bucketsAtom);      // => an empty Map
 * store.get(registry.rootResultAtom);   // => undefined
 */
export const createAdapterRegistry = (): AdapterRegistry => {
  return {
    bucketsAtom: atom<Buckets>(new Map<string, BucketAtom>()),
    rootResultAtom: atom<unknown>(undefined)
  };
};

/**
 * Looks up the atom of a bucket.
 *
 * @param get - Reads an atom: a store's `get`, or the `get` of a derived or
 *   write atom, which also makes that atom depend on what is read.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket.
 * @returns The bucket's atom, or `undefined` while the bucket holds no
 *   entity.
 *
 * @example
 * findBucketAtom(store.get, registry, 'posts');
 * // => the atom of 'posts', or undefined before the first post is written
 */
export const findBucketAtom = (
  get: Getter,
  registry: AdapterRegistry,
  entityType: string
): BucketAtom | undefined => {
  return get(registry.bucketsAtom).get(entityType);
};

/**
 * Looks up the atoms of an entity.
 *
 * @param get - Reads an atom (see `findBucketAtom`).
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The entity's atoms, or `undefined` when the entity is not stored.
 *
 * @example
 * findEntityAtoms(store.get, registry, 'posts', 'p1');
 * // => { fieldsAtom, listsAtom }
 * findEntityAtoms(store.get, registry, 'posts', 'missing');
 * // => undefined
 */
export const findEntityAtoms = (
  get: Getter,
  registry: AdapterRegistry,
  entityType: string,
  id: string
): EntityAtoms | undefined => {
  const bucketAtom = findBucketAtom(get, registry, entityType);

  return bucketAtom ? get(bucketAtom).get(id) : undefined;
};

/**
 * Creates a read-only atom of the map of list atoms of one entity.
 *
 * 1. `undefined` while the entity is not stored; the map once it is.
 * 2. The map is the one in the entity's `listsAtom`: it changes only when a
 *    list is added or dropped, not when ids change.
 * 3. Every call creates a new atom. Keep the atom to subscribe to it.
 *
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns An atom of the entity's list atoms by path.
 *
 * @example
 * const listSlotAtom = ensureEntityRelationSlotAtom(registry, 'posts', 'p1');
 *
 * store.get(listSlotAtom);
 * // => undefined before posts/p1 is written, afterwards for example
 * //    Map { 'comments' => <atom of ['c1']> }
 */
export const ensureEntityRelationSlotAtom = (
  registry: AdapterRegistry,
  entityType: string,
  id: string
): Atom<EntityRelationMap | undefined> => {
  return atom(get => {
    const entityAtoms = findEntityAtoms(get, registry, entityType, id);

    return entityAtoms ? get(entityAtoms.listsAtom) : undefined;
  });
};

/**
 * Removes an entity from the store.
 *
 * 1. The entity leaves its bucket: a new map without it goes into the
 *    bucket's atom, so the id leaves the bucket's order and readers of the
 *    entity see that it is gone.
 * 2. A bucket that loses its last entity leaves the map of buckets.
 * 3. Nothing else refers to the entity's atoms. Once no reader holds them
 *    either, they can be given up.
 *
 * @param store - Reads and writes atoms: a store, or the `get` and `set` of
 *   a write atom.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns `true` when an entity was removed, `false` when there was none.
 *
 * @example
 * // stored: posts/p1, the only entity of 'posts'.
 * removeEntity(store, registry, 'posts', 'p1');   // => true
 * removeEntity(store, registry, 'posts', 'p1');   // => false, already gone
 *
 * store.get(registry.bucketsAtom).has('posts');   // => false
 */
export const removeEntity = (
  store: AtomAccess,
  registry: AdapterRegistry,
  entityType: string,
  id: string
): boolean => {
  const buckets = store.get(registry.bucketsAtom);
  const bucketAtom = buckets.get(entityType);
  if (!bucketAtom) {
    return false;
  }

  const entities = store.get(bucketAtom);
  if (!entities.has(id)) {
    return false;
  }

  const remainingEntities = new Map(entities);
  remainingEntities.delete(id);
  store.set(bucketAtom, remainingEntities);

  if (remainingEntities.size === 0) {
    const remainingBuckets = new Map(buckets);
    remainingBuckets.delete(entityType);
    store.set(registry.bucketsAtom, remainingBuckets);
  }

  return true;
};
