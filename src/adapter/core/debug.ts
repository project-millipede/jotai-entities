import type { Atom } from 'jotai/vanilla';
import {
  entityRegistryKey,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { AdapterStore } from '../common/types';
import type {
  GraphAdapterDebug,
  GraphAtomSelectors,
  GraphBucketMap,
  GraphBucketKey,
  GraphEntityAtomDebugEntry,
  GraphEntityAtomSummary,
  GraphEntityAtomVerification
} from './types';

type SubscribableStore = AdapterStore & {
  sub?: <Value>(atom: Atom<Value>, listener: () => void) => () => void;
};

type CreateGraphDebugToolsInput<TBuckets extends GraphBucketMap> = {
  store: AdapterStore;
  registry: AdapterRegistry;
  selectors: GraphAtomSelectors<TBuckets>;
};

const toEntityKey = <TBuckets extends GraphBucketMap>(
  entry: Pick<GraphEntityAtomDebugEntry<TBuckets>, 'bucketKey' | 'id'>
) => {
  return `${entry.bucketKey}:${entry.id}`;
};

const summarizeEntityAtomsFromEntries = <TBuckets extends GraphBucketMap>(
  entries: GraphEntityAtomDebugEntry<TBuckets>[],
  bucketKey?: string
): GraphEntityAtomSummary => {
  const uniqueEntityKeys = new Set(entries.map(toEntityKey));
  const uniqueSelectorAtomIds = new Set(entries.map(entry => entry.selectorAtomId));
  const uniqueRecordAtomIds = new Set(
    entries
      .map(entry => entry.recordAtomId)
      .filter((id): id is number => typeof id === 'number')
  );

  const recordAtomToEntities = new Map<number, string[]>();

  for (const entry of entries) {
    if (typeof entry.recordAtomId !== 'number') {
      continue;
    }

    const entityKeys = recordAtomToEntities.get(entry.recordAtomId) ?? [];
    entityKeys.push(toEntityKey(entry));
    recordAtomToEntities.set(entry.recordAtomId, entityKeys);
  }

  const reusedRecordAtoms = [...recordAtomToEntities.entries()]
    .filter(([, entityKeys]) => entityKeys.length > 1)
    .map(([recordAtomId, entityKeys]) => ({
      recordAtomId,
      entityKeys
    }));

  return {
    bucketKey: bucketKey ?? 'ALL',
    entityCount: entries.length,
    uniqueEntityKeyCount: uniqueEntityKeys.size,
    uniqueSelectorAtomCount: uniqueSelectorAtomIds.size,
    uniqueRecordAtomCount: uniqueRecordAtomIds.size,
    oneSelectorAtomPerEntity: uniqueSelectorAtomIds.size === entries.length,
    oneRecordAtomPerEntity: uniqueRecordAtomIds.size === entries.length,
    reusedRecordAtoms
  };
};

const verifyEntityAtomSummary = (
  summary: GraphEntityAtomSummary
): GraphEntityAtomVerification => {
  const violations: string[] = [];

  if (summary.uniqueEntityKeyCount !== summary.entityCount) {
    violations.push('Duplicate entity keys detected in debug snapshot.');
  }

  if (!summary.oneSelectorAtomPerEntity) {
    violations.push('Selector atom identity is not one-to-one with entities.');
  }

  if (!summary.oneRecordAtomPerEntity) {
    violations.push('Record atom identity is not one-to-one with entities.');
  }

  if (summary.reusedRecordAtoms.length > 0) {
    violations.push('Record atoms are reused across multiple entities.');
  }

  return {
    ok: violations.length === 0,
    violations,
    summary
  };
};

export const createGraphDebugTools = <TBuckets extends GraphBucketMap>({
  store,
  registry,
  selectors
}: CreateGraphDebugToolsInput<TBuckets>): GraphAdapterDebug<TBuckets> => {
  const atomDebugIds = new WeakMap<object, number>();
  let nextAtomDebugId = 1;

  const getAtomDebugId = (atomRef: object): number => {
    const existing = atomDebugIds.get(atomRef);
    if (existing !== undefined) {
      return existing;
    }

    const next = nextAtomDebugId;
    nextAtomDebugId += 1;
    atomDebugIds.set(atomRef, next);
    return next;
  };

  const listEntityAtoms = (
    bucketKey?: GraphBucketKey<TBuckets>
  ): GraphEntityAtomDebugEntry<TBuckets>[] => {
    const bucketKeys =
      typeof bucketKey === 'string'
        ? [bucketKey]
        : (store.get(registry.bucketKeysAtom) as Array<GraphBucketKey<TBuckets>>);

    const result: GraphEntityAtomDebugEntry<TBuckets>[] = [];

    for (const currentBucketKey of bucketKeys) {
      const bucketSlotAtom = registry.bucketSlots.get(currentBucketKey);
      const bucketSlot = bucketSlotAtom ? store.get(bucketSlotAtom) : undefined;

      const entityOrder = bucketSlot ? store.get(bucketSlot.orderAtom) : [];
      const entityMap = bucketSlot
        ? store.get(bucketSlot.entityMapAtom)
        : undefined;

      for (const id of entityOrder) {
        const selectorAtom = selectors.entityAtom(currentBucketKey, id);
        const recordAtom = entityMap?.get(id);

        const relationSlotAtom = registry.entityRelationSlots.get(
          entityRegistryKey(currentBucketKey, id)
        );
        const relationMap = relationSlotAtom
          ? store.get(relationSlotAtom)
          : undefined;

        result.push({
          bucketKey: currentBucketKey,
          id,
          selectorAtomId: getAtomDebugId(selectorAtom),
          recordAtomId: recordAtom ? getAtomDebugId(recordAtom) : undefined,
          relationPaths: relationMap ? [...relationMap.keys()] : [],
          value: store.get(selectorAtom)
        });
      }
    }

    return result;
  };

  const summarizeEntityAtoms = (
    bucketKey?: GraphBucketKey<TBuckets>
  ): GraphEntityAtomSummary => {
    const entities = listEntityAtoms(bucketKey);
    return summarizeEntityAtomsFromEntries<TBuckets>(entities, bucketKey);
  };

  const verifyEntityAtoms = (
    bucketKey?: GraphBucketKey<TBuckets>
  ): GraphEntityAtomVerification => {
    const summary = summarizeEntityAtoms(bucketKey);
    return verifyEntityAtomSummary(summary);
  };

  const logEntityAtoms = (
    bucketKey?: GraphBucketKey<TBuckets>
  ): void => {
    console.info('[graph-adapter] entity atom entries', {
      bucketKey,
      entities: listEntityAtoms(bucketKey)
    });
  };

  const logEntityAtomSummary = (
    bucketKey?: GraphBucketKey<TBuckets>
  ): void => {
    const verification = verifyEntityAtoms(bucketKey);

    console.info('[graph-adapter] entity atom summary', {
      bucketKey,
      ok: verification.ok,
      violations: verification.violations,
      summary: verification.summary
    });
  };

  const subscribeEntity = <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K,
    id: string,
    listener: (value: TBuckets[K] | undefined) => void
  ): (() => void) | undefined => {
    const selector = selectors.entityAtom(bucketKey, id);
    const subscribableStore = store as SubscribableStore;

    const emit = () => {
      listener(subscribableStore.get(selector));
    };

    if (!subscribableStore.sub) {
      emit();
      console.warn(
        '[graph-adapter] store does not expose sub(atom, listener); subscribeEntity is no-op.'
      );
      return undefined;
    }

    emit();
    return subscribableStore.sub(selector, emit);
  };

  return {
    listEntityAtoms,
    summarizeEntityAtoms,
    verifyEntityAtoms,
    logEntityAtoms,
    logEntityAtomSummary,
    subscribeEntity
  };
};
