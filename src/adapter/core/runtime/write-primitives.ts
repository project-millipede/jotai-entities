/**
 * Shared write primitive operations for the graph adapter runtime.
 *
 * Provides low-level mutation primitives that delegate to common write operations
 * and emit mutation events. These primitives are used by CRUD and relationOps APIs.
 */

import {
  applyEntityMergePatch as applyEntityMergePatchOperation,
  applyRelationOps as applyRelationOpsOperation,
  deleteEntityPatch as deleteEntityPatchOperation,
  type GraphWriteContext
} from '../../common/normalizer-core-adapter';
import type { AdapterMutationEvent, EntityBucketMap } from '../../common/types';
import { ADAPTER_MUTATION_KIND as mutationKind } from '../../common/types';
import type { GraphAdapterWritePrimitives } from './types';

/**
 * Builds the three write primitives the CRUD and relation APIs are made of.
 *
 * 1. Each primitive runs one write rule and reports it: the rule's boolean
 *    goes into the mutation event and is returned to the caller.
 * 2. Whether something changed is decided by the write rule alone. Nothing
 *    here reads the store before or after a write to find out.
 * 3. An event is emitted for every call, also when nothing changed. The
 *    event then carries `changed: false` or `deleted: false`.
 *
 * @param input - What the primitives are built from.
 * @param input.writeContext - The store port, the schema's relations and the
 *   options, handed to every write rule.
 * @param input.emitMutation - Called once per write with its mutation event.
 * @returns `applyEntityMergePatch`, `applyRelationOps` and `deleteEntity`.
 *
 * @example
 * const { applyEntityMergePatch } = buildWritePrimitives({
 *   writeContext,
 *   emitMutation: event => events.push(event)
 * });
 *
 * // stored: posts/p1 = { id: 'p1', title: 'Post 1' }
 * applyEntityMergePatch({
 *   bucketKey: 'posts',
 *   id: 'p1',
 *   partial: { title: 'Post 1' }
 * });
 * // => false
 * // events: [{ kind: 'entity.merge', bucketKey: 'posts', id: 'p1', changed: false }]
 */
const buildWritePrimitives = <TBuckets extends EntityBucketMap>(input: {
  writeContext: GraphWriteContext;
  emitMutation: (event: AdapterMutationEvent) => void;
}): GraphAdapterWritePrimitives<TBuckets> => {
  const { writeContext, emitMutation } = input;

  return {
    applyEntityMergePatch: patch => {
      const changed = applyEntityMergePatchOperation(writeContext, patch);

      emitMutation({
        kind: mutationKind.ENTITY_MERGE,
        bucketKey: patch.bucketKey,
        id: patch.id,
        changed
      });

      return changed;
    },
    applyRelationOps: patch => {
      const changed = applyRelationOpsOperation(writeContext, patch);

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
      const deleted = deleteEntityPatchOperation(writeContext, patch);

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
