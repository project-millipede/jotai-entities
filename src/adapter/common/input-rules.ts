import type { RelationResolver } from './schema-relations';
import { describeValueKind, stringKeysOf } from '../../utils/type-utils';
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
 * Checks that the bound schema describes a bucket, and throws when it does
 * not.
 *
 * 1. A bucket is described when an entity schema with that key is one of the
 *    schema's roots or is referred to, directly or through other schemas, by
 *    one of them.
 * 2. A bucket that is described may be empty.
 * 3. The adapter keeps nothing outside its schema: without a description it
 *    cannot know which fields of an entity are relations.
 *
 * @param relationResolver - The relations the bound schema declares, by
 *   bucket. It answers `undefined` for a bucket the schema does not describe.
 * @param bucketKey - The bucket to check.
 * @returns Nothing.
 * @throws {TypeError} When the schema does not describe the bucket.
 *
 * @example
 * // The schema describes posts, and comments through posts.
 * assertKnownBucket(relationResolver, 'comments');
 * // passes
 * assertKnownBucket(relationResolver, 'drafts');
 * // TypeError: Bucket "drafts": the schema does not describe this bucket.
 */
export const assertKnownBucket = (
  relationResolver: RelationResolver,
  bucketKey: string
): void => {
  if (relationResolver(bucketKey) === undefined) {
    throw new TypeError(
      `Bucket "${bucketKey}": the schema does not describe this bucket.`
    );
  }
};

/**
 * Checks the buckets of a normalized payload before any of it is stored.
 *
 * 1. Every bucket the payload names has to be described by the schema.
 * 2. The whole payload is checked first, so a payload that breaks a rule
 *    stores nothing: not the entities before the faulty one, and not the
 *    result.
 *
 * @param relationResolver - The relations the bound schema declares.
 * @param buckets - The `entities` of the payload, by bucket key.
 * @returns Nothing.
 * @throws {TypeError} When the payload names a bucket the schema does not
 *   describe.
 *
 * @example
 * assertIngestPayload(relationResolver, {
 *   posts: { p1: { id: 'p1', title: 'Post 1' } },
 *   drafts: { d1: { id: 'd1' } }
 * });
 * // TypeError: Bucket "drafts": the schema does not describe this bucket.
 */
export const assertIngestPayload = (
  relationResolver: RelationResolver,
  buckets: Record<string, unknown>
): void => {
  for (const bucketKey of stringKeysOf(buckets)) {
    assertKnownBucket(relationResolver, bucketKey);
  }
};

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
