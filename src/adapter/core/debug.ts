import {
  findEntityRelationSlotAtom,
  findEntitySlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import type { AdapterStore, EntityRecord } from '../common/types';
import type {
  GraphAdapterDebug,
  GraphAtomSelectors,
  GraphEntityAtomDebugEntry,
  GraphEntityAtomSummary,
  GraphEntityAtomVerification
} from './types';

type CreateGraphDebugToolsInput = {
  store: AdapterStore;
  registry: AdapterRegistry;
  selectors: GraphAtomSelectors;
};

const toEntityKey = (
  entry: Pick<GraphEntityAtomDebugEntry, 'bucketKey' | 'id'>
) => {
  return `${entry.bucketKey}:${entry.id}`;
};

const summarizeEntityAtomsFromEntries = (
  entries: GraphEntityAtomDebugEntry[],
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

/**
 * Builds the debug tools. Not generic, for the same reason as
 * `createGraphSelectors`: it reads the string-keyed registry directly.
 */
export const createGraphDebugTools = ({
  store,
  registry,
  selectors
}: CreateGraphDebugToolsInput): GraphAdapterDebug => {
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

  const listEntityAtoms = (entityType?: string): GraphEntityAtomDebugEntry[] => {
    const entityTypes =
      typeof entityType === 'string'
        ? [entityType]
        : store.get(registry.entityTypeKeysAtom);

    const result: GraphEntityAtomDebugEntry[] = [];

    for (const currentEntityType of entityTypes) {
      const orderAtom = registry.orderAtoms.get(currentEntityType);
      const entityOrder = orderAtom ? store.get(orderAtom) : [];

      for (const id of entityOrder) {
        const selectorAtom = selectors.entityAtom(currentEntityType, id);

        const entitySlotAtom = findEntitySlotAtom(
          registry,
          currentEntityType,
          id
        );
        const recordAtom = entitySlotAtom ? store.get(entitySlotAtom) : undefined;

        const relationSlotAtom = findEntityRelationSlotAtom(
          registry,
          currentEntityType,
          id
        );
        const relationMap = relationSlotAtom
          ? store.get(relationSlotAtom)
          : undefined;

        result.push({
          bucketKey: currentEntityType,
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

  const summarizeEntityAtoms = (bucketKey?: string): GraphEntityAtomSummary => {
    const entities = listEntityAtoms(bucketKey);
    return summarizeEntityAtomsFromEntries(entities, bucketKey);
  };

  const verifyEntityAtoms = (
    bucketKey?: string
  ): GraphEntityAtomVerification => {
    const summary = summarizeEntityAtoms(bucketKey);
    return verifyEntityAtomSummary(summary);
  };

  const logEntityAtoms = (bucketKey?: string): void => {
    console.info('[graph-adapter] entity atom entries', {
      bucketKey,
      entities: listEntityAtoms(bucketKey)
    });
  };

  const logEntityAtomSummary = (bucketKey?: string): void => {
    const verification = verifyEntityAtoms(bucketKey);

    console.info('[graph-adapter] entity atom summary', {
      bucketKey,
      ok: verification.ok,
      violations: verification.violations,
      summary: verification.summary
    });
  };

  const subscribeEntity = (
    entityType: string,
    id: string,
    listener: (value: EntityRecord | undefined) => void
  ): (() => void) => {
    const selector = selectors.entityAtom(entityType, id);

    const emit = () => {
      listener(store.get(selector));
    };

    emit();
    return store.sub(selector, emit);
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
