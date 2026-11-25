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
 * Creates the store port on top of a Jotai store.
 *
 * 1. This is where a value becomes an atom: one atom per entity and one per
 *    list, found through the registry.
 * 2. Nothing in here decides what is written. It stores what the graph rules
 *    hand over.
 * 3. A stored value is replaced only when a different reference is given, so
 *    an unchanged value notifies nobody.
 *
 * @param store - The Jotai store that holds the values.
 * @param registry - The registry that finds the atom for a bucket, id or list.
 * @returns The store port the graph rules write through.
 *
 * @example
 * const graphStore = createJotaiGraphStore(createStore(), createAdapterRegistry());
 *
 * graphStore.writeEntity('posts', 'p1', { id: 'p1', title: 'Post 1' });
 * graphStore.readEntity('posts', 'p1');
 * // => { id: 'p1', title: 'Post 1' }
 */
export const createJotaiGraphStore = (
  store: AdapterStore,
  registry: AdapterRegistry
): GraphStore => {
  /**
   * Reads one entity from its atom.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored record, or `undefined` when the entity has no atom.
   */
  const readEntity = (
    bucketKey: string,
    id: string
  ): EntityRecord | undefined => {
    const entityAtom = getEntityAtom(store, registry, bucketKey, id);

    return entityAtom ? store.get(entityAtom) : undefined;
  };

  /**
   * Stores one entity in its atom, creating the atom when there is none.
   *
   * 1. A new entity: `ensureEntityAtom` creates its atom holding `record`,
   *    adds the id to the bucket's order and makes the bucket known.
   * 2. An existing entity: its atom is set to `record`.
   * 3. Setting an atom to the value it already holds notifies nobody, so the
   *    set after a creation has no effect.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @param record - The record to store.
   * @returns Nothing.
   */
  const writeEntity = (
    bucketKey: string,
    id: string,
    record: EntityRecord
  ): void => {
    const entityAtom = ensureEntityAtom(store, registry, bucketKey, id, record);

    store.set(entityAtom, record);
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
   * Makes the list atoms of one entity match `lists`.
   *
   * 1. An existing list atom is set only when the given array is a different
   *    reference from the one it holds.
   * 2. A new name gets a new atom; a name missing from `lists` loses its atom.
   * 3. The map of list atoms in the entity's slot is replaced only when a
   *    name was added or dropped, or when the slot was still empty. A change
   *    of ids alone leaves that map as it is.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @param lists - The complete set of lists the entity should have.
   * @returns Nothing.
   *
   * @example
   * // slot of posts/p1: Map { 'comments' => atom(['c1']) }
   * writeEntityLists('posts', 'p1', new Map([['comments', ['c1', 'c2']]]));
   * // the 'comments' atom now holds ['c1', 'c2']; the slot's map is the same
   * // object as before, because no name was added or dropped.
   */
  const writeEntityLists = (
    bucketKey: string,
    id: string,
    lists: EntityLists
  ): void => {
    const listSlotAtom = ensureEntityRelationSlotAtom(registry, bucketKey, id);
    const storedListAtoms = store.get(listSlotAtom);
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

      if (!Object.is(store.get(listAtom), ids)) {
        store.set(listAtom, ids);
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
      store.set(listSlotAtom, nextListAtoms);
    }
  };

  return {
    readEntity,
    writeEntity,
    removeEntity: (bucketKey, id) =>
      removeEntity(store, registry, bucketKey, id),
    readEntityLists,
    writeEntityLists,
    readResult: () => store.get(registry.rootResultAtom),
    writeResult: result => {
      store.set(registry.rootResultAtom, result);
    }
  };
};
