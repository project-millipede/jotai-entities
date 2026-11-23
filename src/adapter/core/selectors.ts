import { atom, type Atom } from 'jotai/vanilla';
import {
  ensureEntitySlotAtom,
  ensureOrderAtom,
  ensureEntityRelationSlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { RelationPath } from '../common/types';
import type { GraphAtomSelectors, GraphBucketKey } from './types';
import { createCacheKey, getOrCreateCachedAtom } from './cache';

export const createGraphSelectors = <TBuckets extends Record<string, Record<string, unknown>>>(
  registry: AdapterRegistry
): GraphAtomSelectors<TBuckets> => {
  const orderSelectorCache = new Map<string, Atom<string[]>>();
  const sizeSelectorCache = new Map<string, Atom<number>>();
  const entitySelectorCache = new Map<string, Atom<unknown>>();
  const relationPathListSelectorCache = new Map<string, Atom<unknown>>();
  const relationIdListSelectorCache = new Map<
    string,
    Atom<string[] | undefined>
  >();

  const entityAtom = <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ): Atom<TBuckets[K] | undefined> => {
    return getOrCreateCachedAtom(
      entitySelectorCache,
      createCacheKey(entityType, id),
      () =>
        atom<TBuckets[K] | undefined>(get => {
          const entitySlot = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!entitySlot) {
            return undefined;
          }

          return get(entitySlot) as TBuckets[K] | undefined;
        })
    ) as Atom<TBuckets[K] | undefined>;
  };

  const orderAtom = <K extends GraphBucketKey<TBuckets>>(
    entityType: K
  ): Atom<string[]> => {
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

  const sizeAtom = <K extends GraphBucketKey<TBuckets>>(
    entityType: K
  ): Atom<number> => {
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

  const relationPathListAtom = <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ): Atom<Array<RelationPath<TBuckets[K]>>> => {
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

          return [...relationMap.keys()] as Array<RelationPath<TBuckets[K]>>;
        })
    ) as Atom<Array<RelationPath<TBuckets[K]>>>;
  };

  const relationIdListAtom = <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string,
    relationPath: RelationPath<TBuckets[K]>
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
