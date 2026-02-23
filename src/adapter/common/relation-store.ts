import { applyIdArrayOperations } from '../../merge-v2/relation-operations';
import { dedupeStringArray } from '../../utils/string-array';

export const applyNormalizedRelationOps = (
  existingIds: readonly string[],
  operations: {
    add?: readonly string[];
    remove?: readonly string[];
  }
): string[] => {
  const add = dedupeStringArray(operations.add ?? []);
  const remove = dedupeStringArray(operations.remove ?? []);

  return applyIdArrayOperations(existingIds, { add, remove });
};
