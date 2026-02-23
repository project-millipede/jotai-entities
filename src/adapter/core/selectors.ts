import { atom, type Atom } from 'jotai/vanilla';
import {
  ensureBucketSlotAtom,
  ensureEntityRelationSlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { EntityBucketMap, RelationPath } from '../common/types';
import type { GraphAtomSelectors, GraphBucketKey } from './types';
import { createCacheKey, getOrCreateCachedAtom } from './cache';

export const createGraphSelectors = <TBuckets extends EntityBucketMap>(
  registry: AdapterRegistry
): GraphAtomSelectors<TBuckets> => {
  const bucketOrderSelectorCache = new Map<string, Atom<string[]>>();
  const bucketSizeSelectorCache = new Map<string, Atom<number>>();
  const entitySelectorCache = new Map<string, Atom<unknown>>();
  const relationPathListSelectorCache = new Map<string, Atom<unknown>>();
  const relationIdListSelectorCache = new Map<
    string,
    Atom<string[] | undefined>
  >();

  const entityAtom = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K,
    id: string
  ): Atom<TBuckets[K] | undefined> => {
    return getOrCreateCachedAtom(
      entitySelectorCache,
      createCacheKey(bucketKey, id),
      () =>
        atom<TBuckets[K] | undefined>(get => {
          const bucketSlot = get(ensureBucketSlotAtom(registry, bucketKey));
          if (!bucketSlot) {
            return undefined;
          }

          const recordAtom = get(bucketSlot.entityMapAtom).get(id);
          return recordAtom ? (get(recordAtom) as TBuckets[K]) : undefined;
        })
    ) as Atom<TBuckets[K] | undefined>;
  };

  const bucketOrderAtom = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K
  ): Atom<string[]> => {
    return getOrCreateCachedAtom(
      bucketOrderSelectorCache,
      createCacheKey(bucketKey),
      () =>
        atom(get => {
          const bucketSlot = get(ensureBucketSlotAtom(registry, bucketKey));
          if (!bucketSlot) {
            return [];
          }

          return get(bucketSlot.orderAtom);
        })
    );
  };

  const bucketSizeAtom = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K
  ): Atom<number> => {
    return getOrCreateCachedAtom(
      bucketSizeSelectorCache,
      createCacheKey(bucketKey),
      () =>
        atom(get => {
          const bucketSlot = get(ensureBucketSlotAtom(registry, bucketKey));
          if (!bucketSlot) {
            return 0;
          }

          return get(bucketSlot.entityMapAtom).size;
        })
    );
  };

  const relationPathListAtom = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K,
    id: string
  ): Atom<Array<RelationPath<TBuckets[K]>>> => {
    return getOrCreateCachedAtom(
      relationPathListSelectorCache,
      createCacheKey(bucketKey, id),
      () =>
        atom(get => {
          const entity = get(entityAtom(bucketKey, id));
          if (!entity) {
            return [];
          }

          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, bucketKey, id)
          );
          if (!relationMap) {
            return [];
          }

          return [...relationMap.keys()] as Array<RelationPath<TBuckets[K]>>;
        })
    ) as Atom<Array<RelationPath<TBuckets[K]>>>;
  };

  const relationIdListAtom = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K,
    id: string,
    relationPath: RelationPath<TBuckets[K]>
  ): Atom<string[] | undefined> => {
    return getOrCreateCachedAtom(
      relationIdListSelectorCache,
      createCacheKey(bucketKey, id, relationPath),
      () =>
        atom(get => {
          const entity = get(entityAtom(bucketKey, id));
          if (!entity) {
            return undefined;
          }

          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, bucketKey, id)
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
    bucketOrderAtom,
    bucketSizeAtom,
    entityAtom,
    relationPathListAtom,
    relationIdListAtom
  };
};
