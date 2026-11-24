import { atom, type Atom } from 'jotai/vanilla';
import {
  ensureEntitySlotAtom,
  ensureOrderAtom,
  ensureEntityRelationSlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { EntityRecord } from '../common/types';
import type { GraphAtomSelectors } from './types';
import { createCacheKey, getOrCreateCachedAtom } from './cache';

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
  const orderSelectorCache = new Map<string, Atom<string[]>>();
  const sizeSelectorCache = new Map<string, Atom<number>>();
  const entitySelectorCache = new Map<string, Atom<EntityRecord | undefined>>();
  const relationPathListSelectorCache = new Map<string, Atom<string[]>>();
  const relationIdListSelectorCache = new Map<
    string,
    Atom<string[] | undefined>
  >();

  const entityAtom = (
    entityType: string,
    id: string
  ): Atom<EntityRecord | undefined> => {
    return getOrCreateCachedAtom(
      entitySelectorCache,
      createCacheKey(entityType, id),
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
      createCacheKey(entityType),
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
      createCacheKey(entityType),
      () =>
        atom(get => {
          const orderAtom = registry.orderAtoms.get(entityType);
          if (!orderAtom) {
            return 0;
          }

          return get(orderAtom).length;
        })
    );
  };

  const relationPathListAtom = (
    entityType: string,
    id: string
  ): Atom<string[]> => {
    return getOrCreateCachedAtom(
      relationPathListSelectorCache,
      createCacheKey(entityType, id),
      () =>
        atom(get => {
          const entity = get(entityAtom(entityType, id));
          if (!entity) {
            return [];
          }

          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!relationMap) {
            return [];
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
      createCacheKey(entityType, id, relationPath),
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

  return {
    orderAtom,
    sizeAtom,
    entityAtom,
    relationPathListAtom,
    relationIdListAtom
  };
};
