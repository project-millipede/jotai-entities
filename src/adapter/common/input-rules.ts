import { getValueAtPath } from './entity-store';
import {
  declaredListRelationPaths,
  type RelationResolver
} from './schema-relations';
import type { EntityRecord } from './types';
import { assertEntityId } from '../../normalizer/utils';
import { describeValueKind } from '../../utils/type-utils';
import { isArray, isPlainObject, isRecord } from '../../utils/guards';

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
 * Checks that an entity of a payload carries the id it is stored under.
 *
 * 1. The key is what the entity is found by, so it has to be an id: a string
 *    with content.
 * 2. The entity's own `id` has to be present and equal to that key. Two
 *    different ids for one entity would make it unclear which one a reader
 *    gets.
 *
 * @param bucketKey - The bucket the entity sits in.
 * @param key - The key the entity sits under inside that bucket.
 * @param entity - The entity record.
 * @returns Nothing.
 * @throws {TypeError} When the key or the entity's `id` is not an id, or when
 *   the two differ.
 *
 * @example
 * assertEntityKeyMatchesId('posts', 'p1', { id: 'p1', title: 'Post 1' });
 * // passes
 * assertEntityKeyMatchesId('posts', 'p1', { id: 'p2', title: 'Post 1' });
 * // TypeError: Entity "posts": the id "p2" does not match its key "p1".
 * assertEntityKeyMatchesId('posts', 'p1', { title: 'Post 1' });
 * // TypeError: Entity "posts": the id must be a string, got undefined.
 */
export const assertEntityKeyMatchesId = (
  bucketKey: string,
  key: string,
  entity: EntityRecord
): void => {
  const { id } = entity;

  assertEntityId(bucketKey, key);
  assertEntityId(bucketKey, id);

  if (id !== key) {
    throw new TypeError(
      `Entity "${bucketKey}": the id "${id}" does not match its key "${key}".`
    );
  }
};

/**
 * Checks that a record handed to a write carries no other id than the id of
 * the call.
 *
 * 1. A record without an `id` is accepted. The id of the call names the
 *    entity; the caller does not have to repeat it inside the record.
 * 2. A record whose `id` differs from the id of the call is rejected. The id
 *    of an entity cannot be changed by writing to it.
 *
 * @param bucketKey - The bucket of the entity the call names.
 * @param id - The id of the call.
 * @param record - The record handed to the write.
 * @returns Nothing.
 * @throws {TypeError} When the record carries another id.
 *
 * @example
 * assertRecordId('posts', 'p1', { title: 'Hello' });
 * // passes
 * assertRecordId('posts', 'p1', { id: 'p1', title: 'Hello' });
 * // passes
 * assertRecordId('posts', 'p1', { id: 'p2', title: 'Hello' });
 * // TypeError: Entity "posts": the id "p2" of the record does not match the
 * // id "p1" of the call.
 */
export const assertRecordId = (
  bucketKey: string,
  id: string,
  record: EntityRecord
): void => {
  const { id: recordId } = record;

  if (recordId !== undefined && recordId !== id) {
    throw new TypeError(
      `Entity "${bucketKey}": the id "${String(recordId)}" of the record does not match the id "${id}" of the call.`
    );
  }
};

/**
 * Checks the fields of an entity that the schema declares as list relations.
 *
 * 1. A declared field that is missing, `undefined` or `null` means "no list"
 *    and is accepted.
 * 2. Any other value has to be a list of string ids (`assertRelationIds`). A
 *    value that is not is never stored as plain data in the place of a list.
 * 3. Fields the schema does not declare as list relations are not looked at:
 *    they are plain data and may hold anything.
 *
 * @param bucketKey - The bucket of the entity.
 * @param entity - The entity record as it is about to be stored.
 * @param declaredPaths - The list-relation paths the schema declares for the
 *   bucket.
 * @returns Nothing.
 * @throws {TypeError} When a declared field holds something other than a
 *   list of string ids.
 *
 * @example
 * // The schema declares 'comments' as a list relation of posts.
 * assertDeclaredLists('posts', { id: 'p1', comments: ['c1'] }, ['comments']);
 * // passes
 * assertDeclaredLists('posts', { id: 'p1', comments: null }, ['comments']);
 * // passes: no list
 * assertDeclaredLists('posts', { id: 'p1', tags: [1, 2] }, ['comments']);
 * // passes: 'tags' is not declared
 * assertDeclaredLists('posts', { id: 'p1', comments: 'c1' }, ['comments']);
 * // TypeError: Entity "posts": the list "comments" must be a list of string
 * // ids, got string.
 */
export const assertDeclaredLists = (
  bucketKey: string,
  entity: EntityRecord,
  declaredPaths: readonly string[]
): void => {
  for (const relationPath of declaredPaths) {
    const value = getValueAtPath(entity, relationPath);
    if (value === undefined || value === null) {
      continue;
    }

    assertRelationIds(bucketKey, relationPath, value);
  }
};

/**
 * Checks a normalized payload before any of it is stored.
 *
 * 1. The whole payload is checked first, so a payload that breaks a rule
 *    stores nothing: not the entities before the faulty one, and not the
 *    result.
 * 2. Every bucket the payload names has to be described by the schema
 *    (`assertKnownBucket`).
 * 3. Every entity has to carry the id it is stored under
 *    (`assertEntityKeyMatchesId`).
 * 4. Every declared list relation of an entity has to be a list of string
 *    ids, or be absent (`assertDeclaredLists`).
 * 5. A bucket or an entity that is not a plain object is not checked. The
 *    ingest skips those.
 *
 * @param relationResolver - The relations the bound schema declares.
 * @param buckets - The `entities` of the payload, by bucket key.
 * @returns Nothing.
 * @throws {TypeError} When the payload breaks one of the rules above.
 *
 * @example
 * assertIngestPayload(relationResolver, {
 *   posts: { p1: { id: 'p1', title: 'Post 1', comments: ['c1'] } },
 *   drafts: { d1: { id: 'd1' } }
 * });
 * // TypeError: Bucket "drafts": the schema does not describe this bucket.
 *
 * @example
 * assertIngestPayload(relationResolver, {
 *   posts: { p1: { id: 'p1', title: 'Post 1', comments: ['c1', 7] } }
 * });
 * // TypeError: Entity "posts": the list "comments" must hold string ids, got
 * // number at index 1.
 */
export const assertIngestPayload = (
  relationResolver: RelationResolver,
  buckets: Record<string, unknown>
): void => {
  for (const [bucketKey, bucket] of Object.entries(buckets)) {
    assertKnownBucket(relationResolver, bucketKey);

    if (!isRecord(bucket)) {
      continue;
    }

    const declaredPaths = declaredListRelationPaths(relationResolver, bucketKey);

    for (const [key, entity] of Object.entries(bucket)) {
      if (!isPlainObject(entity)) {
        continue;
      }

      assertEntityKeyMatchesId(bucketKey, key, entity);
      assertDeclaredLists(bucketKey, entity, declaredPaths);
    }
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
