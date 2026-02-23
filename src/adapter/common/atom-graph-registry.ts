import { atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { AdapterOptions, AdapterStore, EntityRecord } from './types';

export type EntityAtom = PrimitiveAtom<EntityRecord>;
export type RelationIdsAtom = PrimitiveAtom<string[]>;
export type BucketEntityMap = Map<string, EntityAtom>;

export type BucketSlot = {
  entityMapAtom: PrimitiveAtom<BucketEntityMap>;
  orderAtom: PrimitiveAtom<string[]>;
};

export type EntityRelationMap = Map<string, RelationIdsAtom>;

/**
 * Non-reactive atom-ref registry pattern.
 *
 * Both maps below intentionally store atom *references* in plain `Map`s.
 *
 * Shared rationale:
 * 1) These maps hold runtime wiring metadata (key -> atom config), not domain data.
 * 2) Jotai tracks reactivity from `get(atom)` reads, not from JS `Map` mutations.
 * 3) Selectors first resolve a stable atom ref from the map, then subscribe to
 *    the slot atom value reactively (`get(slotAtom)`).
 *
 * Reactivity model:
 * - Non-reactive lookup: `registryMap.get(key)` (reference resolution only).
 * - Reactive state: slot atom value (`... | undefined`) read in selector atoms.
 *
 * Why this is safe:
 * - No consumer depends on "map changed" events.
 * - Lifecycle changes are represented by slot atom values (`undefined` <-> value),
 *   which are fully reactive.
 *
 * Purpose:
 * - Keep atom identity stable for dynamic keys (atom-family-like behavior)
 *   without recreating atom configs during reads.
 */
export type AdapterRegistry = {
  options?: AdapterOptions;
  bucketKeysAtom: PrimitiveAtom<string[]>;
  rootResultAtom: PrimitiveAtom<unknown>;

  /**
   * Registry key: `bucketKey`.
   *
   * Stores one slot-atom reference per bucket. A bucket slot describes bucket
   * lifecycle and points to the bucket's entity-map atom and order atom.
   */
  bucketSlots: Map<string, PrimitiveAtom<BucketSlot | undefined>>;

  /**
   * Registry key: `${bucketKey}:${id}` (entity-scoped composite key).
   *
   * Uses a composite key because relation slots belong to a specific entity,
   * not to the bucket as a whole. `id` alone is not globally unique across
   * buckets, so `bucketKey + id` avoids collisions.
   */
  entityRelationSlots: Map<
    string,
    PrimitiveAtom<EntityRelationMap | undefined>
  >;
};

export const entityRegistryKey = (bucketKey: string, id: string): string => {
  return `${bucketKey}:${id}`;
};

export const createAdapterRegistry = (
  options?: AdapterOptions
): AdapterRegistry => {
  return {
    options,
    bucketKeysAtom: atom<string[]>([]),
    rootResultAtom: atom<unknown>(undefined),
    bucketSlots: new Map(),
    entityRelationSlots: new Map()
  };
};

export const ensureBucketSlotAtom = (
  registry: AdapterRegistry,
  bucketKey: string
): PrimitiveAtom<BucketSlot | undefined> => {
  let bucketSlotAtom = registry.bucketSlots.get(bucketKey);
  if (!bucketSlotAtom) {
    bucketSlotAtom = atom<BucketSlot | undefined>(undefined);
    registry.bucketSlots.set(bucketKey, bucketSlotAtom);
  }

  return bucketSlotAtom;
};

export const ensureEntityRelationSlotAtom = (
  registry: AdapterRegistry,
  bucketKey: string,
  id: string
): PrimitiveAtom<EntityRelationMap | undefined> => {
  const key = entityRegistryKey(bucketKey, id);
  let relationSlotAtom = registry.entityRelationSlots.get(key);

  if (!relationSlotAtom) {
    relationSlotAtom = atom<EntityRelationMap | undefined>(undefined);
    registry.entityRelationSlots.set(key, relationSlotAtom);
  }

  return relationSlotAtom;
};

const ensureBucketKey = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string
): boolean => {
  const keys = store.get(registry.bucketKeysAtom);
  if (keys.includes(bucketKey)) {
    return false;
  }

  store.set(registry.bucketKeysAtom, [...keys, bucketKey]);
  return true;
};

export const ensureBucketAtoms = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string
): BucketSlot => {
  const bucketSlotAtom = ensureBucketSlotAtom(registry, bucketKey);
  let bucketSlot = store.get(bucketSlotAtom);

  if (!bucketSlot) {
    bucketSlot = {
      entityMapAtom: atom<BucketEntityMap>(new Map()),
      orderAtom: atom<string[]>([])
    };
    store.set(bucketSlotAtom, bucketSlot);
  }

  ensureBucketKey(store, registry, bucketKey);
  return bucketSlot;
};

export const getEntityAtom = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string,
  id: string
): EntityAtom | undefined => {
  const bucketSlotAtom = registry.bucketSlots.get(bucketKey);
  if (!bucketSlotAtom) {
    return undefined;
  }

  const bucketSlot = store.get(bucketSlotAtom);
  if (!bucketSlot) {
    return undefined;
  }

  return store.get(bucketSlot.entityMapAtom).get(id);
};

export const ensureEntityAtom = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string,
  id: string,
  initialRecord: EntityRecord
): EntityAtom => {
  const { entityMapAtom, orderAtom } = ensureBucketAtoms(
    store,
    registry,
    bucketKey
  );

  const currentEntityMap = store.get(entityMapAtom);
  let nextEntityMap = currentEntityMap;
  let entityAtom = currentEntityMap.get(id);

  if (!entityAtom) {
    entityAtom = atom<EntityRecord>(initialRecord);
    nextEntityMap = new Map(currentEntityMap);
    nextEntityMap.set(id, entityAtom);
    store.set(entityMapAtom, nextEntityMap);
  }

  const currentOrder = store.get(orderAtom);
  if (!currentOrder.includes(id)) {
    store.set(orderAtom, [...currentOrder, id]);
  }

  return entityAtom;
};

export const removeEntity = (
  store: AdapterStore,
  registry: AdapterRegistry,
  bucketKey: string,
  id: string
): boolean => {
  const bucketSlotAtom = registry.bucketSlots.get(bucketKey);
  if (!bucketSlotAtom) {
    return false;
  }

  const bucketSlot = store.get(bucketSlotAtom);
  if (!bucketSlot) {
    return false;
  }

  const currentEntityMap = store.get(bucketSlot.entityMapAtom);
  if (!currentEntityMap.has(id)) {
    return false;
  }

  const nextEntityMap = new Map(currentEntityMap);
  nextEntityMap.delete(id);
  store.set(bucketSlot.entityMapAtom, nextEntityMap);

  const currentOrder = store.get(bucketSlot.orderAtom);
  store.set(
    bucketSlot.orderAtom,
    currentOrder.filter(currentId => currentId !== id)
  );

  const relationSlotAtom = registry.entityRelationSlots.get(
    entityRegistryKey(bucketKey, id)
  );
  if (relationSlotAtom) {
    store.set(relationSlotAtom, undefined);
  }

  if (nextEntityMap.size === 0) {
    store.set(bucketSlotAtom, undefined);

    const keys = store.get(registry.bucketKeysAtom);
    if (keys.includes(bucketKey)) {
      store.set(
        registry.bucketKeysAtom,
        keys.filter(existingKey => existingKey !== bucketKey)
      );
    }
  }

  return true;
};
