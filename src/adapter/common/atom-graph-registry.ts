import { atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { AdapterStore, EntityRecord } from './types';

export type EntityAtom = PrimitiveAtom<EntityRecord>;
export type RelationIdsAtom = PrimitiveAtom<string[]>;
export type EntityRelationMap = Map<string, RelationIdsAtom>;

/**
 * Non-reactive atom-ref registry pattern.
 *
 * These maps store atom *references* in plain Maps.
 *
 * Shared rationale:
 * 1) These maps hold runtime wiring metadata (key -> atom config), not domain data.
 * 2) Jotai tracks reactivity from `get(atom)` reads, not from JS `Map` mutations.
 * 3) Selectors first resolve a stable atom ref from the map, then subscribe to
 *    the slot atom value reactively (`get(slotAtom)`).
 *
 * Reactivity model:
 * - Non-reactive lookup: `registryMap.get(key)` (reference resolution only).
 * - Reactive state: slot atom value (`EntityAtom | undefined`) read in selector atoms.
 *
 * Why this is safe:
 * - No consumer depends on "map changed" events.
 * - Lifecycle changes are represented by slot atom values (`undefined` <-> `EntityAtom`),
 *   which are fully reactive.
 *
 * Purpose:
 * - Keep atom identity stable for dynamic keys (atom-family-like behavior)
 *   without recreating atom configs during reads.
 */
export type AdapterRegistry = {
  entityTypeKeysAtom: PrimitiveAtom<string[]>;
  rootResultAtom: PrimitiveAtom<unknown>;

  /**
   * Registry key: `entityType` (e.g., 'users', 'posts').
   *
   * Stores order atom per entity type. Tracks ID ordering for the type.
   */
  orderAtoms: Map<string, PrimitiveAtom<string[]>>;

  /**
   * Registry key: `${entityType}:${id}` (entity-scoped composite key).
   *
   * Each entry is a slot atom holding the entity atom for a specific instance.
   * - `undefined`: Entity not loaded or deleted
   * - `EntityAtom`: Entity loaded and accessible
   *
   * Example key: 'posts:p1' -> slot atom for post p1
   */
  entitySlots: Map<string, PrimitiveAtom<EntityAtom | undefined>>;

  /**
   * Registry key: `${entityType}:${id}` (entity-scoped composite key).
   *
   * Stores relation map per entity instance.
   * - `undefined`: No relations loaded for this entity
   * - `EntityRelationMap`: Relations available
   *
   * Example key: 'posts:p1' -> slot atom with Map { 'comments' -> RelationIdsAtom }
   */
  entityRelationSlots: Map<
    string,
    PrimitiveAtom<EntityRelationMap | undefined>
  >;
};

/**
 * Builds the key under which the registry keeps the slots of one entity.
 *
 * 1. The key is the bucket and the id joined by a colon.
 * 2. The parts are not escaped, so two different pairs can give one key when
 *    a bucket or an id contains a colon.
 *
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The registry key.
 *
 * @example
 * entityRegistryKey('posts', 'p1');
 * // => 'posts:p1'
 * entityRegistryKey('a:b', 'c') === entityRegistryKey('a', 'b:c');
 * // => true, both are 'a:b:c'
 */
export const entityRegistryKey = (entityType: string, id: string): string => {
  return `${entityType}:${id}`;
};

/**
 * Creates an empty registry for one adapter.
 *
 * 1. The two atoms every adapter has are created here: the list of buckets,
 *    empty, and the last result, `undefined`.
 * 2. The three maps start empty and are filled as buckets and entities are
 *    first asked for or written.
 *
 * @returns A registry that holds no bucket and no entity.
 *
 * @example
 * const registry = createAdapterRegistry();
 *
 * store.get(registry.entityTypeKeysAtom);   // => []
 * store.get(registry.rootResultAtom);       // => undefined
 * registry.entitySlots.size;                // => 0
 */
export const createAdapterRegistry = (): AdapterRegistry => {
  return {
    entityTypeKeysAtom: atom<string[]>([]),
    rootResultAtom: atom<unknown>(undefined),
    // Type arguments are spelled out: a bare `new Map()` is `Map<any, any>`.
    orderAtoms: new Map<string, PrimitiveAtom<string[]>>(),
    entitySlots: new Map<string, PrimitiveAtom<EntityAtom | undefined>>(),
    entityRelationSlots: new Map<
      string,
      PrimitiveAtom<EntityRelationMap | undefined>
    >()
  };
};

/**
 * Returns the atom that holds the id order of a bucket, creating it when
 * there is none.
 *
 * 1. The same bucket always gives the same atom.
 * 2. A new order atom holds an empty list. Creating it does not make the
 *    bucket known; `ensureEntityTypeOrder` does that.
 *
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket.
 * @returns The order atom of the bucket.
 *
 * @example
 * ensureOrderAtom(registry, 'posts') === ensureOrderAtom(registry, 'posts');
 * // => true
 */
export const ensureOrderAtom = (
  registry: AdapterRegistry,
  entityType: string
): PrimitiveAtom<string[]> => {
  let orderAtom = registry.orderAtoms.get(entityType);
  if (!orderAtom) {
    orderAtom = atom<string[]>([]);
    registry.orderAtoms.set(entityType, orderAtom);
  }

  return orderAtom;
};

/**
 * Returns the slot of an entity, creating it when there is none.
 *
 * 1. The same bucket and id always give the same slot atom, whether the
 *    entity exists or not. That is what lets a reader subscribe before the
 *    entity arrives, and stay subscribed after it is removed.
 * 2. The slot holds the entity's atom while the entity exists, and
 *    `undefined` otherwise. A new slot holds `undefined`.
 *
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The slot atom of the entity.
 *
 * @example
 * const slotAtom = ensureEntitySlotAtom(registry, 'posts', 'p1');
 *
 * store.get(slotAtom);
 * // => undefined before posts/p1 is written, its entity atom afterwards
 */
export const ensureEntitySlotAtom = (
  registry: AdapterRegistry,
  entityType: string,
  id: string
): PrimitiveAtom<EntityAtom | undefined> => {
  const key = entityRegistryKey(entityType, id);
  let entitySlotAtom = registry.entitySlots.get(key);

  if (!entitySlotAtom) {
    entitySlotAtom = atom<EntityAtom | undefined>(undefined);
    registry.entitySlots.set(key, entitySlotAtom);
  }

  return entitySlotAtom;
};

/**
 * Returns the slot that holds the list atoms of an entity, creating it when
 * there is none.
 *
 * 1. The same bucket and id always give the same slot atom.
 * 2. The slot holds a map from list name to that list's atom, or `undefined`
 *    when no lists were written for the entity. A new slot holds `undefined`.
 *
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The slot atom for the entity's list atoms.
 *
 * @example
 * const listSlotAtom = ensureEntityRelationSlotAtom(registry, 'posts', 'p1');
 *
 * store.get(listSlotAtom);
 * // => undefined before lists are written for posts/p1, afterwards for
 * //    example Map { 'comments' => <atom of ['c1']> }
 */
export const ensureEntityRelationSlotAtom = (
  registry: AdapterRegistry,
  entityType: string,
  id: string
): PrimitiveAtom<EntityRelationMap | undefined> => {
  const key = entityRegistryKey(entityType, id);
  let relationSlotAtom = registry.entityRelationSlots.get(key);

  if (!relationSlotAtom) {
    relationSlotAtom = atom<EntityRelationMap | undefined>(undefined);
    registry.entityRelationSlots.set(key, relationSlotAtom);
  }

  return relationSlotAtom;
};

/**
 * Adds a bucket to the list of known buckets, unless it is in it already.
 *
 * @param store - The Jotai store that holds the list.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket.
 * @returns `true` when the bucket was added, `false` when it was known.
 *
 * @example
 * ensureEntityTypeKey(store, registry, 'posts');   // => true
 * ensureEntityTypeKey(store, registry, 'posts');   // => false
 * store.get(registry.entityTypeKeysAtom);          // => ['posts']
 */
const ensureEntityTypeKey = (
  store: AdapterStore,
  registry: AdapterRegistry,
  entityType: string
): boolean => {
  const keys = store.get(registry.entityTypeKeysAtom);
  if (keys.includes(entityType)) {
    return false;
  }

  store.set(registry.entityTypeKeysAtom, [...keys, entityType]);
  return true;
};

/**
 * Makes a bucket known and returns the atom that holds its id order.
 *
 * 1. The order atom is created when there is none.
 * 2. The bucket joins the list of known buckets, also while it holds no
 *    entity yet.
 *
 * @param store - The Jotai store that holds the values.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket.
 * @returns The order atom of the bucket.
 *
 * @example
 * const orderAtom = ensureEntityTypeOrder(store, registry, 'posts');
 *
 * store.get(orderAtom);                      // => []
 * store.get(registry.entityTypeKeysAtom);    // => ['posts']
 */
export const ensureEntityTypeOrder = (
  store: AdapterStore,
  registry: AdapterRegistry,
  entityType: string
): PrimitiveAtom<string[]> => {
  const orderAtom = ensureOrderAtom(registry, entityType);
  const currentOrder = store.get(orderAtom);

  if (!currentOrder) {
    store.set(orderAtom, []);
  }

  ensureEntityTypeKey(store, registry, entityType);
  return orderAtom;
};

/**
 * Looks up the atom of an entity without creating anything.
 *
 * @param store - The Jotai store that holds the slot.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @returns The entity's atom, or `undefined` when the entity was never
 *   written or has been removed.
 *
 * @example
 * getEntityAtom(store, registry, 'posts', 'missing');
 * // => undefined, and the registry is unchanged
 */
export const getEntityAtom = (
  store: AdapterStore,
  registry: AdapterRegistry,
  entityType: string,
  id: string
): EntityAtom | undefined => {
  const entitySlotAtom = registry.entitySlots.get(
    entityRegistryKey(entityType, id)
  );
  if (!entitySlotAtom) {
    return undefined;
  }

  return store.get(entitySlotAtom);
};

/**
 * Returns the atom of an entity, creating the entity when it does not exist.
 *
 * 1. An entity that exists keeps its atom and its value: `initialRecord` is
 *    ignored.
 * 2. A new entity gets an atom holding `initialRecord`, and that atom is put
 *    into the entity's slot, so readers of the slot are notified.
 * 3. The id joins the end of its bucket's order unless it is in it, and the
 *    bucket becomes known.
 *
 * @param store - The Jotai store that holds the values.
 * @param registry - The registry of the adapter.
 * @param entityType - The bucket the entity belongs to.
 * @param id - The id of the entity.
 * @param initialRecord - The record a new entity starts with.
 * @returns The entity's atom.
 *
 * @example
 * const first = ensureEntityAtom(store, registry, 'posts', 'p1', {
 *   id: 'p1',
 *   title: 'A'
 * });
 * const second = ensureEntityAtom(store, registry, 'posts', 'p1', {
 *   id: 'p1',
 *   title: 'B'
 * });
 *
 * first === second;    // => true
 * store.get(first);    // => { id: 'p1', title: 'A' }
 */
export const ensureEntityAtom = (
  store: AdapterStore,
  registry: AdapterRegistry,
  entityType: string,
  id: string,
  initialRecord: EntityRecord
): EntityAtom => {
  // Ensure order atom exists for this type
  const orderAtom = ensureEntityTypeOrder(store, registry, entityType);

  // Get or create entity slot
  const entitySlotAtom = ensureEntitySlotAtom(registry, entityType, id);
  let entityAtom = store.get(entitySlotAtom);

  if (!entityAtom) {
    entityAtom = atom<EntityRecord>(initialRecord);
    store.set(entitySlotAtom, entityAtom);
  }

  const currentOrder = store.get(orderAtom);
  if (!currentOrder.includes(id)) {
    store.set(orderAtom, [...currentOrder, id]);
  }

  return entityAtom;
};

/**
 * Removes an entity from the store.
 *
 * 1. The entity's slot is set to `undefined`, so readers of the slot are
 *    notified and see that the entity is gone.
 * 2. The id leaves its bucket's order, and the slot of the entity's list
 *    atoms is set to `undefined`.
 * 3. A bucket that loses its last entity leaves the list of known buckets.
 * 4. The registry keeps the two slots and the order atom. An entity that
 *    returns gets a new atom in the same slot.
 *
 * @param store - The Jotai store that holds the values.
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
 * store.get(registry.entityTypeKeysAtom);         // => []
 * registry.entitySlots.has('posts:p1');           // => true, the slot stays
 */
export const removeEntity = (
  store: AdapterStore,
  registry: AdapterRegistry,
  entityType: string,
  id: string
): boolean => {
  const entitySlotAtom = registry.entitySlots.get(
    entityRegistryKey(entityType, id)
  );
  if (!entitySlotAtom) {
    return false;
  }

  const entityAtom = store.get(entitySlotAtom);
  if (!entityAtom) {
    return false;
  }

  // Clear entity slot
  store.set(entitySlotAtom, undefined);

  const orderAtom = registry.orderAtoms.get(entityType);
  if (orderAtom) {
    const currentOrder = store.get(orderAtom);
    store.set(
      orderAtom,
      currentOrder.filter(currentId => currentId !== id)
    );
  }

  const relationSlotAtom = registry.entityRelationSlots.get(
    entityRegistryKey(entityType, id)
  );
  if (relationSlotAtom) {
    store.set(relationSlotAtom, undefined);
  }

  // Check if this was the last entity of this type
  const orderAtomCheck = registry.orderAtoms.get(entityType);
  if (orderAtomCheck) {
    const remainingIds = store.get(orderAtomCheck);
    if (remainingIds.length === 0) {
      // Clean up type tracking
      const keys = store.get(registry.entityTypeKeysAtom);
      if (keys.includes(entityType)) {
        store.set(
          registry.entityTypeKeysAtom,
          keys.filter(key => key !== entityType)
        );
      }
    }
  }

  return true;
};
