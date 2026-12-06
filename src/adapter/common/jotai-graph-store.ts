import { atom, type Getter, type Setter } from 'jotai/vanilla';
import {
  findEntityAtoms,
  removeEntity,
  type AdapterRegistry,
  type BucketAtom,
  type BucketEntities,
  type EntityAtoms,
  type EntityRelationMap,
  type RelationIdsAtom
} from './atom-graph-registry';
import { createBatchedWrite } from './create-batched-write';
import type {
  BucketWrite,
  EntityLists,
  EntityWrite,
  GraphStore,
  IngestWrite
} from './store-port';
import type { AdapterStore, EntityRecord } from './types';

/** The entities of a bucket that holds none. Shared and never written to. */
const NO_ENTITIES: BucketEntities = new Map<string, EntityAtoms>();

/**
 * What a new atom holds before its first value is set.
 *
 * An atom keeps its initial value for as long as the atom lives (`atom.init`),
 * also after another value was set. An atom created WITH its data would
 * therefore pin that first value in memory: the first record of an entity
 * through every later update, and the first map of a bucket, with every
 * entity in it, after those entities were removed. So every data atom is
 * created with one of these shared, empty values, and its data is set
 * straight afterwards, inside the same write. Nobody ever reads them.
 */
const NO_FIELDS: EntityRecord = Object.freeze({});
const NO_LIST_IDS: string[] = [];
Object.freeze(NO_LIST_IDS);
const NO_LIST_ATOMS: EntityRelationMap = new Map<string, RelationIdsAtom>();

/**
 * Creates the atom of one list and sets its ids.
 *
 * @param set - The `set` of the write this belongs to.
 * @param ids - The ids the list starts with.
 * @returns The atom of the list, holding `ids`.
 */
const createListAtom = (set: Setter, ids: string[]): RelationIdsAtom => {
  const listAtom = atom<string[]>(NO_LIST_IDS);
  set(listAtom, ids);

  return listAtom;
};

/**
 * Creates the atoms of a new entity.
 *
 * 1. Every atom is created empty and set straight afterwards, so that none
 *    of them pins its first value (see `NO_FIELDS`).
 *
 * @param set - The `set` of the write this belongs to.
 * @param write - The fields and the lists the entity starts with.
 * @returns A fields atom holding the fields, and a lists atom holding one
 *   new atom per list.
 *
 * @example
 * createEntityAtoms(set, {
 *   id: 'p1',
 *   fields: { id: 'p1', title: 'Post 1' },
 *   lists: new Map([['comments', ['c1']]])
 * });
 * // => { fieldsAtom → { id: 'p1', title: 'Post 1' },
 * //      listsAtom  → Map { 'comments' => <atom of ['c1']> } }
 */
const createEntityAtoms = (set: Setter, write: EntityWrite): EntityAtoms => {
  const listAtoms: EntityRelationMap = new Map<string, RelationIdsAtom>();
  for (const [name, ids] of write.lists) {
    listAtoms.set(name, createListAtom(set, ids));
  }

  const fieldsAtom = atom<EntityRecord>(NO_FIELDS);
  set(fieldsAtom, write.fields);

  const listsAtom = atom<EntityRelationMap>(NO_LIST_ATOMS);
  set(listsAtom, listAtoms);

  return { fieldsAtom, listsAtom };
};

/**
 * Makes the list atoms of an entity that exists match `lists`.
 *
 * 1. An existing list atom is set only when the given array is a different
 *    reference from the one it holds.
 * 2. A new list name gets a new atom; a name missing from `lists` loses its
 *    atom.
 * 3. The map in the entity's lists atom is replaced only when a name was
 *    added or dropped. A change of ids alone leaves that map as it is.
 *
 * @param get - The `get` of the write this belongs to.
 * @param set - The `set` of the write this belongs to.
 * @param entityAtoms - The atoms of the entity.
 * @param lists - The complete set of lists the entity should have.
 * @returns Nothing.
 *
 * @example
 * // listsAtom holds Map { 'comments' => atom(['c1']) }
 * writeEntityLists(get, set, entityAtoms, new Map([['comments', ['c1', 'c2']]]));
 * // The 'comments' atom now holds ['c1', 'c2']; the map in listsAtom is the
 * // same object as before, because no name was added or dropped.
 */
const writeEntityLists = (
  get: Getter,
  set: Setter,
  entityAtoms: EntityAtoms,
  lists: EntityLists
): void => {
  const currentListAtoms = get(entityAtoms.listsAtom);

  // Copied on the first change only: the map is replaced when the set of
  // names changes, and left alone when only ids change.
  let nextListAtoms = currentListAtoms;

  for (const [name, ids] of lists) {
    const listAtom = nextListAtoms.get(name);

    if (!listAtom) {
      if (nextListAtoms === currentListAtoms) {
        nextListAtoms = new Map(currentListAtoms);
      }
      nextListAtoms.set(name, createListAtom(set, ids));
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

  if (nextListAtoms !== currentListAtoms) {
    set(entityAtoms.listsAtom, nextListAtoms);
  }
};

/**
 * Creates the store port on top of a Jotai store.
 *
 * 1. This is where a value becomes an atom: one atom for the fields of an
 *    entity and one per list.
 * 2. The atoms are kept inside the store and nowhere else: a root atom holds
 *    a map of bucket atoms, and each bucket atom holds a map from id to the
 *    atoms of that entity (see `AdapterRegistry`).
 * 3. Nothing in here decides what is written. It stores what the graph rules
 *    hand over.
 * 4. A stored value is replaced only when a different reference is given, so
 *    an unchanged value notifies nobody.
 * 5. One call of `writeEntities` is one write: readers are notified once,
 *    when all of it is stored. An ingest groups all its bucket writes and
 *    the result in one action.
 *
 * @param store - The Jotai store that holds the values.
 * @param registry - The two root atoms of the adapter.
 * @returns The store port the graph rules write through.
 *
 * @example
 * const graphStore = createJotaiGraphStore(createStore(), createAdapterRegistry());
 *
 * graphStore.writeEntities('posts', [
 *   {
 *     id: 'p1',
 *     fields: { id: 'p1', title: 'Post 1' },
 *     lists: new Map([['comments', ['c1']]])
 *   }
 * ]);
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
   * @returns The stored fields, or `undefined` when the entity is not stored.
   */
  const readEntity = (
    bucketKey: string,
    id: string
  ): EntityRecord | undefined => {
    const entityAtoms = findEntityAtoms(store.get, registry, bucketKey, id);

    return entityAtoms ? store.get(entityAtoms.fieldsAtom) : undefined;
  };

  /**
   * Reads the lists of one entity from their atoms.
   *
   * @param bucketKey - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The stored arrays by list name, or `undefined` when the entity
   *   is not stored.
   */
  const readEntityLists = (
    bucketKey: string,
    id: string
  ): EntityLists | undefined => {
    const entityAtoms = findEntityAtoms(store.get, registry, bucketKey, id);
    if (!entityAtoms) {
      return undefined;
    }

    const lists = new Map<string, string[]>();
    for (const [name, listAtom] of store.get(entityAtoms.listsAtom)) {
      lists.set(name, store.get(listAtom));
    }

    return lists;
  };

  /**
   * The one write that stores entities of a bucket.
   *
   * It is a write atom on purpose. Jotai notifies readers when a write is
   * complete, so everything set in here reaches a reader as one change. Set
   * through separate store calls, a reader of a whole entity would see its
   * new fields next to its old lists in between, and a reader of the
   * bucket's order would be notified once per new entity.
   *
   * 1. An entity that exists keeps its atoms: its fields atom is set, which
   *    does nothing for the reference it holds, and its list atoms are
   *    brought in line (`writeEntityLists`). The bucket's map is not touched.
   * 2. An entity that is new gets new atoms (`createEntityAtoms`) and is put
   *    at the end of a copy of the bucket's map. The map is copied once,
   *    however many entities are new, and put into the bucket's atom at the
   *    end.
   * 3. A bucket that held no entity gets a new atom, which is added to the
   *    map of buckets.
   *
   * @example
   * // posts holds p1.
   * store.set(writeEntitiesAtom, {
   *   bucketKey: 'posts',
   *   entities: [
   *     { id: 'p1', fields: { id: 'p1', title: 'New' }, lists: new Map() },
   *     { id: 'p2', fields: { id: 'p2' }, lists: new Map() },
   *     { id: 'p3', fields: { id: 'p3' }, lists: new Map() }
   *   ]
   * });
   * // The fields atom of p1 holds the new record. The atom of 'posts' holds
   * // one new map with p1, p2 and p3. Every reader was notified once.
   */
  const writeEntitiesAtom = atom(null, (get, set, write: BucketWrite) => {
    const { bucketKey, entities } = write;

    const buckets = get(registry.bucketsAtom);
    const bucketAtom = buckets.get(bucketKey);
    const currentEntities = bucketAtom ? get(bucketAtom) : NO_ENTITIES;

    // Copied on the first new entity only.
    let nextEntities: Map<string, EntityAtoms> | undefined;

    for (const entityWrite of entities) {
      const entityAtoms =
        currentEntities.get(entityWrite.id) ?? nextEntities?.get(entityWrite.id);

      if (!entityAtoms) {
        nextEntities ??= new Map(currentEntities);
        nextEntities.set(entityWrite.id, createEntityAtoms(set, entityWrite));
        continue;
      }

      set(entityAtoms.fieldsAtom, entityWrite.fields);
      writeEntityLists(get, set, entityAtoms, entityWrite.lists);
    }

    if (!nextEntities) {
      return;
    }

    if (bucketAtom) {
      set(bucketAtom, nextEntities);
      return;
    }

    // Created empty and then set: see `NO_FIELDS`.
    const newBucketAtom = atom<BucketEntities>(NO_ENTITIES);
    set(newBucketAtom, nextEntities);

    const nextBuckets = new Map<string, BucketAtom>(buckets);
    nextBuckets.set(bucketKey, newBucketAtom);
    set(registry.bucketsAtom, nextBuckets);
  });

  /**
   * The one write that removes an entity, so that readers see the entity and,
   * where it was the last one, its bucket go in one change.
   */
  const removeEntityAtom = atom(
    null,
    (get, set, bucketKey: string, id: string): boolean => {
      return removeEntity({ get, set }, registry, bucketKey, id);
    }
  );

  const applyIngest = createBatchedWrite(
    (_get, set, ingestWrite: IngestWrite) => {
      for (const bucketWrite of ingestWrite.buckets) {
        set(writeEntitiesAtom, bucketWrite);
      }

      if (Object.hasOwn(ingestWrite, 'result')) {
        set(registry.rootResultAtom, ingestWrite.result);
      }
    }
  );

  return {
    readEntity,
    writeEntities: (bucketKey, entities) => {
      store.set(writeEntitiesAtom, { bucketKey, entities });
    },
    removeEntity: (bucketKey, id) => store.set(removeEntityAtom, bucketKey, id),
    readEntityLists,
    readResult: () => store.get(registry.rootResultAtom),
    writeIngest: ingestWrite => applyIngest(store.set, ingestWrite)
  };
};
