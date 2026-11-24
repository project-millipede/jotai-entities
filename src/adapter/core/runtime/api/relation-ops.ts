/**
 * Relation operations API for the graph adapter.
 *
 * Provides imperative mutations for relation ID arrays: append, prepend, remove, and replace.
 * Operates on entity relations with target existence validation.
 */

import type {
  GraphBucketKey,
  GraphBucketMap,
  GraphRelationIdsWriteInput,
  GraphRelationOpsApi
} from '../../types';
import type {
  GraphAdapterWritePrimitives,
  IsListRelationPathFn,
  ReadEntityFn
} from '../types';

import { hasTargetEntity } from '../utils';

const buildRelationOps = <TBuckets extends GraphBucketMap>(input: {
  readEntity: ReadEntityFn<TBuckets>;
  writePrimitives: GraphAdapterWritePrimitives<TBuckets>;
  isListRelationPath: IsListRelationPathFn;
}): GraphRelationOpsApi<TBuckets> => {
  const { readEntity, writePrimitives, isListRelationPath } = input;

  const applyRelationOperation = <K extends GraphBucketKey<TBuckets>>(
    relationInput: GraphRelationIdsWriteInput<TBuckets, K>,
    kind: 'append' | 'prepend' | 'remove' | 'replace',
    requireNonEmptyIds = true
  ): boolean => {
    if (requireNonEmptyIds && relationInput.ids.length === 0) {
      return false;
    }

    if (!hasTargetEntity(readEntity, relationInput)) {
      return false;
    }

    // Bound to a schema: a relation op on a field the schema does not declare
    // as a list relation would rewrite plain data as if it were ids.
    if (
      !isListRelationPath(relationInput.bucketKey, relationInput.relationPath)
    ) {
      return false;
    }

    writePrimitives.applyRelationOps({
      kind,
      bucketKey: relationInput.bucketKey,
      id: relationInput.id,
      relationPath: relationInput.relationPath,
      ids: relationInput.ids
    });

    return true;
  };

  const relationOps: GraphRelationOpsApi<TBuckets> = {
    appendIds: input => applyRelationOperation(input, 'append'),
    prependIds: input => applyRelationOperation(input, 'prepend'),
    removeIds: input => applyRelationOperation(input, 'remove'),
    replaceIds: input => applyRelationOperation(input, 'replace', false)
  };

  return relationOps;
};

export { buildRelationOps };
