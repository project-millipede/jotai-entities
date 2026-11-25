import { atom } from 'jotai/vanilla';
import {
  ensureEntityAtom,
  ensureEntityRelationSlotAtom,
  getEntityAtom,
  removeEntity,
  type AdapterRegistry,
  type EntityRelationMap,
  type RelationIdsAtom
} from './atom-graph-registry';
import type { EntityLists, GraphStore } from './store-port';
import type { AdapterStore, EntityRecord } from './types';

/**
 * Everything one entity write carries: which entity, its fields and its
 * complete set of lists.
 */
type EntityWrite = {
  bucketKey: string;
  id: string;
  fields: EntityRecord;
  lists: EntityLists;
};

/**
 * Creates the store port on top of a Jotai store.
 *
 * 1. This is where a value becomes an atom: one atom for the fields of an
 *    entity and one per list, found through the registry.
 * 2. Nothing in here decides what is written. It stores what the graph rules
 *    hand over.
 * 3. A stored value is replaced only when a different reference is given, so
 *    an unchanged value notifies nobody.
 * 4. The fields and the lists of an entity are written in one write, so a
 *    reader of the whole entity is notified once and never sees one without
 *    the other.
 *
 * @param store - The Jotai store that holds the values.
 * @param registry - The registry that finds the atom for a bucket, id or list.
 * @returns The store port the graph rules write through.
 *
 * @example
 * const graphStore = createJotaiGraphStore(createStore(), createAdapterRegistry());
 *
 * graphStore.writeEntity(
 *   'posts',
 *   'p1',
 *   { id: 'p1', title: 'Post 1' },
 *   new Map([['comments', ['c1']]])
 * );
 * graphStore.readEntity('posts', 'p1');
 * // => { id: 'p1', title: 'Post 1' }
 * graphStore.readEntityLists('posts', 'p1');
 * // => Map { 'comments' => ['c1'] }
 */
export const createJotaiGraphStore = (
  store: AdapterStore,
  registry: AdapterRegistry
): GraphStore => {
  /**
   * Reads the fields of one entity from their atom.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored fields, or `undefined` when the entity has no atom.
   */
  const readEntity = (
    bucketKey: string,
    id: string
  ): EntityRecord | undefined => {
    const entityAtom = getEntityAtom(store, registry, bucketKey, id);

    return entityAtom ? store.get(entityAtom) : undefined;
  };

  /**
   * Reads the lists of one entity from their atoms.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored arrays by list name, or `undefined` when no lists were
   *   written for the entity.
   */
  const readEntityLists = (
    bucketKey: string,
    id: string
  ): EntityLists | undefined => {
    const listAtoms = store.get(
      ensureEntityRelationSlotAtom(registry, bucketKey, id)
    );
    if (!listAtoms) {
      return undefined;
    }

    const lists = new Map<string, string[]>();
    for (const [name, listAtom] of listAtoms) {
      lists.set(name, store.get(listAtom));
    }

    return lists;
  };

  /**
   * The one write that stores an entity: its fields atom and its list atoms.
   *
   * It is a write atom on purpose. Jotai notifies readers when a write is
   * complete, so everything set in here reaches a reader of the whole entity
   * as one change. Set through two separate store calls, the same reader
   * would be notified twice and see the new fields next to the old lists in
   * between.
   *
   * 1. The fields atom is created when the entity is new (`ensureEntityAtom`
   *    also adds the id to the bucket's order and makes the bucket known);
   *    otherwise it is set, which does nothing for the reference it holds.
   * 2. An existing list atom is set only when the given array is a different
   *    reference from the one it holds.
   * 3. A new list name gets a new atom; a name missing from `lists` loses its
   *    atom.
   * 4. The map of list atoms in the entity's slot is replaced only when a
   *    name was added or dropped, or when the slot was still empty. A change
   *    of ids alone leaves that map as it is.
   *
   * @example
   * // slot of posts/p1: Map { 'comments' => atom(['c1']) }
   * store.set(writeEntityAtom, {
   *   bucketKey: 'posts',
   *   id: 'p1',
   *   fields: { id: 'p1', title: 'New' },
   *   lists: new Map([['comments', ['c1', 'c2']]])
   * });
   * // The fields atom holds the new record, the 'comments' atom holds
   * // ['c1', 'c2'], and the slot's map is the same object as before. A
   * // reader of the whole entity was notified once.
   */
  const writeEntityAtom = atom(null, (get, set, write: EntityWrite) => {
    const { bucketKey, id, fields, lists } = write;

    const entityAtom = ensureEntityAtom(
      { get, set },
      registry,
      bucketKey,
      id,
      fields
    );
    set(entityAtom, fields);

    const listSlotAtom = ensureEntityRelationSlotAtom(registry, bucketKey, id);
    const storedListAtoms = get(listSlotAtom);
    const currentListAtoms: EntityRelationMap =
      storedListAtoms ?? new Map<string, RelationIdsAtom>();

    // Copied on the first change only: the map in the slot is replaced when
    // the set of names changes, and left alone when only ids change.
    let nextListAtoms = currentListAtoms;

    for (const [name, ids] of lists) {
      const listAtom = nextListAtoms.get(name);

      if (!listAtom) {
        if (nextListAtoms === currentListAtoms) {
          nextListAtoms = new Map(currentListAtoms);
        }
        nextListAtoms.set(name, atom<string[]>(ids));
        continue;
      }

      if (!Object.is(get(listAtom), ids)) {
        set(listAtom, ids);
      }
    }

    for (const name of currentListAtoms.keys()) {
      if (lists.has(name)) {
        continue;
      }

      if (nextListAtoms === currentListAtoms) {
        nextListAtoms = new Map(currentListAtoms);
      }
      nextListAtoms.delete(name);
    }

    if (nextListAtoms !== currentListAtoms || !storedListAtoms) {
      set(listSlotAtom, nextListAtoms);
    }
  });

  return {
    readEntity,
    writeEntity: (bucketKey, id, fields, lists) => {
      store.set(writeEntityAtom, { bucketKey, id, fields, lists });
    },
    removeEntity: (bucketKey, id) =>
      removeEntity(store, registry, bucketKey, id),
    readEntityLists,
    readResult: () => store.get(registry.rootResultAtom),
    writeResult: result => {
      store.set(registry.rootResultAtom, result);
    }
  };
};
