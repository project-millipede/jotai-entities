import { atom, type Atom } from 'jotai/vanilla';
import {
  ensureEntitySlotAtom,
  ensureOrderAtom,
  ensureEntityRelationSlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { EntityRecord } from '../common/types';
import type { GraphAtomSelectors } from './types';
import { createAtomCache, getOrCreateCachedAtom } from './cache';

/**
 * The path list of an entity that tracks no list, or does not exist.
 *
 * One shared array, so that "no paths" is always the same reference: going
 * from one empty state to another (an entity that is created and gets its
 * lists a moment later) notifies nobody. Frozen, because every reader of an
 * empty path list holds this very array.
 */
const NO_RELATION_PATHS: string[] = [];
Object.freeze(NO_RELATION_PATHS);

/**
 * Builds the selector atoms on top of the registry.
 *
 * Deliberately not generic. The registry is keyed by plain strings and stores
 * plain entity records, so that is what these selectors are typed with. The
 * caller's bucket map is applied to the whole runtime in one place
 * (`buildGraphRuntime`), not asserted atom by atom in here.
 */
export const createGraphSelectors = (
  registry: AdapterRegistry
): GraphAtomSelectors => {
  const orderSelectorCache = createAtomCache<string[]>();
  const sizeSelectorCache = createAtomCache<number>();
  const entitySelectorCache = createAtomCache<EntityRecord | undefined>();
  const relationPathListSelectorCache = createAtomCache<string[]>();
  const relationIdListSelectorCache = createAtomCache<string[] | undefined>();

  const entityAtom = (
    entityType: string,
    id: string
  ): Atom<EntityRecord | undefined> => {
    return getOrCreateCachedAtom(
      entitySelectorCache,
      [entityType, id],
      () =>
        atom(get => {
          const entitySlot = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!entitySlot) {
            return undefined;
          }

          return get(entitySlot);
        })
    );
  };

  const orderAtom = (entityType: string): Atom<string[]> => {
    return getOrCreateCachedAtom(
      orderSelectorCache,
      [entityType],
      () =>
        atom(get => {
          const orderAtom = ensureOrderAtom(registry, entityType);
          return get(orderAtom);
        })
    );
  };

  const sizeAtom = (entityType: string): Atom<number> => {
    return getOrCreateCachedAtom(
      sizeSelectorCache,
      [entityType],
      () =>
        atom(get => {
          // Always read through the order atom, also while the bucket does
          // not exist yet. Only then does this atom depend on it and follow
          // the bucket when it appears.
          return get(ensureOrderAtom(registry, entityType)).length;
        })
    );
  };

  const relationPathListAtom = (
    entityType: string,
    id: string
  ): Atom<string[]> => {
    return getOrCreateCachedAtom(
      relationPathListSelectorCache,
      [entityType, id],
      () =>
        atom(get => {
          // Depends on whether the entity exists, not on its record: the
          // slot changes only when the entity is created or removed, so a
          // change of a field does not run this again.
          const entitySlot = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!entitySlot) {
            return NO_RELATION_PATHS;
          }

          // The map is replaced only when a list is added or dropped.
          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!relationMap || relationMap.size === 0) {
            return NO_RELATION_PATHS;
          }

          return [...relationMap.keys()];
        })
    );
  };

  const relationIdListAtom = (
    entityType: string,
    id: string,
    relationPath: string
  ): Atom<string[] | undefined> => {
    return getOrCreateCachedAtom(
      relationIdListSelectorCache,
      [entityType, id, relationPath],
      () =>
        atom(get => {
          const entity = get(entityAtom(entityType, id));
          if (!entity) {
            return undefined;
          }

          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!relationMap) {
            return undefined;
          }

          const relationIds = relationMap.get(relationPath);
          return relationIds ? get(relationIds) : undefined;
        })
    );
  };

  // Derived, so that a reader can follow them but cannot write to them.
  const resultAtom = atom(get => get(registry.rootResultAtom));
  const bucketKeysAtom = atom(get => get(registry.entityTypeKeysAtom));

  return {
    resultAtom,
    bucketKeysAtom,
    orderAtom,
    sizeAtom,
    entityAtom,
    relationPathListAtom,
    relationIdListAtom
  };
};
