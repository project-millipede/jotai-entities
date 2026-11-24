import { atom, type PrimitiveAtom } from 'jotai/vanilla';
import type { RelationResolver } from './schema-relations';
import type { AdapterOptions, AdapterStore, EntityRecord } from './types';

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
  options?: AdapterOptions;

  /**
   * Relations as declared by the schema this adapter is bound to.
   *
   * - Present: the schema decides which fields are relations.
   * - Absent: the adapter was created without a schema and falls back to
   *   treating every array of strings in an entity as a relation.
   */
  relationResolver?: RelationResolver;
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

export const entityRegistryKey = (entityType: string, id: string): string => {
  return `${entityType}:${id}`;
};

export const createAdapterRegistry = (
  options?: AdapterOptions,
  relationResolver?: RelationResolver
): AdapterRegistry => {
  return {
    options,
    relationResolver,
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
