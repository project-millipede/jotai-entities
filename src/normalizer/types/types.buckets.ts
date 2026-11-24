import type { KeysOfUnion } from '../../utils/type-utils';

// ============================================================================
// BUCKET MERGE
// ============================================================================

/**
 * Shared by the bucket walk (`types.atomic.ts`) and the relation paths
 * (`types.relations.ts`).
 *
 * The engine yields one "single-bucket record" per entity schema it reaches,
 * as a union. The four types below turn that union into one object with all
 * buckets. Each type does ONE thing; `MergeBuckets` composes them.
 *
 *   BucketKeyOf      which bucket names are there?
 *   BucketRecordOf   which record holds the bucket with this name?
 *   BucketValueOf    what is stored in that bucket?
 *   MergeBuckets     one property per name, typed with that value
 *
 * Nothing here depends on the rest of the engine or on `type-fest`: the types
 * work on any union of one-property records. The only import is the
 * domain-free `KeysOfUnion` from `utils/type-utils`.
 *
 * Terms:
 * - Bucket: the place where all entities of ONE type are stored, keyed by id.
 *   Its name is the key given to the schema: `entity('posts', ...)` stores its
 *   entities in the bucket named `posts`.
 *
 *     {
 *       'p1': { id: 'p1', title: 'My Great Post', author: 'u1' },
 *       'p2': { id: 'p2', title: 'Second Post', author: 'u2' }
 *     }
 *     // the `posts` bucket: two posts, each with the id of its author
 *
 * - Single-bucket record: an object type with exactly ONE property, the bucket
 *   name, whose value is that bucket.
 *
 *     Record<'posts', Dictionary<NormalizedPost>>
 *     // the same as { posts: Dictionary<NormalizedPost> }
 *
 * The examples below all use this union:
 *
 *   type Buckets =
 *     | Record<'posts', Dictionary<NormalizedPost>>
 *     | Record<'users', Dictionary<NormalizedUser>>
 *     | Record<'comments', Dictionary<NormalizedComment>>;
 */

/**
 * Step 1 of the bucket merge: collect the bucket names.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records
 * - Result: the union of all bucket names
 *
 * Union distribution:
 * Delegates to `KeysOfUnion` (`utils/type-utils`), which reads the key of each
 * record independently and re-unions the results. See there for the full
 * explanation of union distribution.
 *
 * Why distribution matters for unions:
 * - Single-bucket records share no key, so `keyof Buckets` is `never`.
 *
 * Example:
 * ```ts
 * type Result = BucketKeyOf<Buckets>;
 * // Result:
 * //   | 'posts'      // keyof Record<'posts', ...>
 * //   | 'users'      // keyof Record<'users', ...>
 * //   | 'comments'   // keyof Record<'comments', ...>
 * ```
 *
 * Example outcomes:
 * - `BucketKeyOf<Record<'posts', X>>` -> `'posts'`
 * - `BucketKeyOf<never>` -> `never` (no members, so nothing to collect)
 */
export type BucketKeyOf<Union> = KeysOfUnion<Union>;

/**
 * Step 2 of the bucket merge: select the record that holds one bucket.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records, and `Name`, one bucket
 *   name
 * - Result: the member of `Union` that has a bucket called `Name`
 *
 * Step-by-step:
 * 1) Pattern phase:
 *    `Record<Name, unknown>`
 *    - Describes "an object with a property `Name`, whatever its value".
 *
 * 2) Filter phase:
 *    `Extract<Union, ...>`
 *    - Keeps the members of `Union` that fit the pattern.
 *    - Drops all other members.
 *
 * Example outcomes:
 * - `BucketRecordOf<Buckets, 'users'>` ->
 *   `Record<'users', Dictionary<NormalizedUser>>`
 * - `BucketRecordOf<Buckets, 'votes'>` -> `never` (no record has that bucket)
 */
export type BucketRecordOf<Union, Name extends PropertyKey> = Extract<
  Union,
  Record<Name, unknown>
>;

/**
 * Step 3 of the bucket merge: read what one bucket holds.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records, and `Name`, one bucket
 *   name
 * - Result: the value stored under `Name`
 *
 * Step-by-step:
 * 1) Select phase:
 *    `BucketRecordOf<Union, Name>`
 *    - Picks the record that holds the bucket (see `BucketRecordOf`).
 *
 * 2) Read phase:
 *    `...[Name]`
 *    - Reads the value of the property `Name` in that record.
 *
 * Example outcomes:
 * - `BucketValueOf<Buckets, 'users'>` -> `Dictionary<NormalizedUser>`
 * - `BucketValueOf<Record<'posts', 'comments'> | Record<'users', never>,
 *   'posts'>` -> `'comments'`
 */
export type BucketValueOf<Union, Name extends PropertyKey> = BucketRecordOf<
  Union,
  Name
>[Name];

/**
 * Step 4 of the bucket merge: one record with all buckets.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records
 * - Result: one object type with one property per bucket
 *
 * Step-by-step:
 * 1) Name phase:
 *    `BucketKeyOf<Union>`
 *    - Collects every bucket name in the union.
 *
 * 2) Map phase:
 *    `{ [Name in ...]: ... }`
 *    - Creates one property per bucket name.
 *    - Inside the braces, `Name` is ONE bucket name.
 *
 * 3) Value phase:
 *    `BucketValueOf<Union, Name>`
 *    - Types the property with what that bucket holds.
 *
 * Worked example for `MergeBuckets<Buckets>`:
 *
 *   // 1) Name:  'posts' | 'users' | 'comments'
 *   // 2) Map:   three properties: posts, users, comments
 *   // 3) Value: posts    -> Dictionary<NormalizedPost>
 *   //           users    -> Dictionary<NormalizedUser>
 *   //           comments -> Dictionary<NormalizedComment>
 *
 * Case 1 — Entity buckets (used by `NormalizedEntities`)
 * - Each record holds the dictionary of one entity type.
 * - Result: the type of `normalize(...).entities`, so that
 *   `entities.users['u1']` is a `NormalizedUser | undefined`.
 *
 * Case 2 — Relation paths per bucket (used by `ListRelationPathsByBucket`
 *   in `types.relations.ts`)
 * - Each record holds the path names of one entity type.
 * - The merge is the same; only the values differ.
 *
 * Case 3 — No buckets
 * - `Union` is `never`: the schema reaches no entity.
 * - There is no bucket name to map over, so the result has no properties.
 *
 * Example outcomes:
 * - `MergeBuckets<Record<'posts', 'comments'> | Record<'comments', 'votes' |
 *   'replies'> | Record<'users', never>>` ->
 *   `{ posts: 'comments'; comments: 'votes' | 'replies'; users: never }`
 * - `MergeBuckets<never>` -> `{}`
 *
 * Note:
 * - A mapped type is an object by construction. Generic code that only needs
 *   to know "this is an object" (the bound adapters passing a payload to
 *   ingest) gets that answer without the compiler expanding `Union` first.
 */
export type MergeBuckets<Union> = {
  [Name in BucketKeyOf<Union>]: BucketValueOf<Union, Name>;
};
