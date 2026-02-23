/**
 * Shared write primitive operations for the graph adapter runtime.
 *
 * Provides low-level mutation primitives that delegate to common write operations
 * and emit mutation events. These primitives are used by CRUD and relationOps APIs.
 */

import { createAdapterRegistry } from '../../common/atom-graph-registry';
import {
  applyEntityMergePatch as applyEntityMergePatchOperation,
  applyRelationOps as applyRelationOpsOperation,
  deleteEntityPatch as deleteEntityPatchOperation
} from '../../common/normalizer-core-adapter';
import type {
  AdapterMutationEvent,
  AdapterStore,
  EntityBucketMap
} from '../../common/types';
import { ADAPTER_MUTATION_KIND as mutationKind } from '../../common/types';
import type { GraphAdapterWritePrimitives } from './types';

const buildWritePrimitives = <TBuckets extends EntityBucketMap>(input: {
  store: AdapterStore;
  registry: ReturnType<typeof createAdapterRegistry>;
  emitMutation: (event: AdapterMutationEvent) => void;
}): GraphAdapterWritePrimitives<TBuckets> => {
  /**
   * Strategy:
   * Delegate change detection to common write operations and reuse their boolean
   * result for mutation events.
   *
   * This avoids duplicated read-before/read-after probes in runtime wrappers.
   */
  const { store, registry, emitMutation } = input;

  return {
    applyEntityMergePatch: patch => {
      const changed = applyEntityMergePatchOperation(store, registry, patch);

      emitMutation({
        kind: mutationKind.ENTITY_MERGE,
        bucketKey: patch.bucketKey,
        id: patch.id,
        changed
      });

      return changed;
    },
    applyRelationOps: patch => {
      const changed = applyRelationOpsOperation(store, registry, patch);

      emitMutation({
        kind: mutationKind.RELATION_OPS,
        bucketKey: patch.bucketKey,
        id: patch.id,
        relationPath: patch.relationPath,
        changed
      });

      return changed;
    },
    deleteEntity: patch => {
      const deleted = deleteEntityPatchOperation(store, registry, patch);

      emitMutation({
        kind: mutationKind.ENTITY_DELETE,
        bucketKey: patch.bucketKey,
        id: patch.id,
        deleted
      });

      return deleted;
    }
  };
};

export { buildWritePrimitives };
