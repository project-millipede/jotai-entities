import { describeValueKind } from '../../utils/type-utils';
import { isArray } from '../../utils/guards';

/**
 * Input rules: what the adapter accepts at its entry points.
 *
 * 1. Input that breaks a rule is not repaired and not ignored. The call
 *    throws a `TypeError` before anything is read or written, so the store
 *    is left exactly as it was.
 * 2. Every message starts with the entity's bucket, the way the message of
 *    `assertEntityId` does: `Entity "posts": ...`.
 * 3. The rules know buckets, ids and list names. They use no store.
 */

/**
 * Checks the ids handed to a relation list, and throws when one cannot be an
 * id.
 *
 * 1. Every entry is a string with content, like the id of an entity.
 * 2. The message names the bucket, the list and the first entry that breaks
 *    the rule.
 *
 * @param bucketKey - The bucket of the entity that owns the list.
 * @param relationPath - The path of the list inside the entity.
 * @param ids - The value handed in as the list of ids.
 * @returns Nothing.
 * @throws {TypeError} When `ids` is not a list, or an entry is not a string
 *   with content.
 *
 * @example
 * assertRelationIds('posts', 'comments', ['c1', 'c2']);
 * // passes
 * assertRelationIds('posts', 'comments', ['c1', 7]);
 * // TypeError: Entity "posts": the list "comments" must hold string ids, got
 * // number at index 1.
 * assertRelationIds('posts', 'comments', ['c1', '']);
 * // TypeError: Entity "posts": the list "comments" must hold string ids, got
 * // an empty string at index 1.
 */
export const assertRelationIds = (
  bucketKey: string,
  relationPath: string,
  ids: unknown
): void => {
  if (!isArray(ids)) {
    throw new TypeError(
      `Entity "${bucketKey}": the list "${relationPath}" must be a list of string ids, got ${describeValueKind(ids)}.`
    );
  }

  for (const [index, id] of ids.entries()) {
    if (typeof id === 'string' && id !== '') {
      continue;
    }

    const found = id === '' ? 'an empty string' : describeValueKind(id);
    throw new TypeError(
      `Entity "${bucketKey}": the list "${relationPath}" must hold string ids, got ${found} at index ${index}.`
    );
  }
};
