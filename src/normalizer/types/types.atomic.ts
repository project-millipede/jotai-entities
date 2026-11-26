import {
  ExtendsStrict,
  If,
  IterableElement,
  UnknownArray,
  ValueOf
} from 'type-fest';
import { NormalizedEntity } from './types.result';
import {
  CircularMark,
  Dictionary,
  Entities,
  IsWideSchema
} from './types.common';
import type { MergeBuckets } from './types.buckets';
import type { EntitySchemaShape, InputOf } from './types.shape';

// ============================================================================
// LAYER 1: Filter (self-references are taken out before anything else)
// ============================================================================

/**
 * SkipSelfReference<S>
 * --------------------
 * Hands the schema `S` back, unless it is a self-reference.
 *
 * Contract:
 * - Input: `S`, a single schema
 * - Result: `S` itself, or `never` if `S` carries the circular mark
 *
 * Where the mark comes from:
 * - `CircularMark` is the type `{ __mark: 'circular' }`. It exists only at the
 *   type level; no schema object has that property at runtime.
 * - `define(self => ...)` hands the schema to its callback typed as
 *   `this & CircularMark`. That is the only place the library adds the mark.
 *
 * Step-by-step:
 * 1) Match phase:
 *    `S extends CircularMark`
 *    - Checks whether `S` has the marker property.
 *
 * 2) Resolution phase:
 *    `? never : S`
 *    - Match success -> `never` (the self-reference is dropped)
 *    - Match failure -> `S`, unchanged
 *
 * Example:
 * ```ts
 * type Comment = { id: string; body: string; replies?: Comment[] };
 *
 * const commentEntity = schema<Comment>()
 *   .entity('comments', {})
 *   .define(self => ({ replies: [self] }));
 *
 * // `self` inside the callback, and so each element of `replies`:
 * //   EntitySchema<Comment, 'comments', {}> & CircularMark
 * ```
 *
 * Example outcomes:
 * - `SkipSelfReference<typeof commentEntity>` -> `typeof commentEntity`
 *   (the schema itself is not marked)
 * - `SkipSelfReference<typeof commentEntity & CircularMark>` -> `never`
 *   (what `self` is)
 * - `SkipSelfReference<(typeof commentEntity & CircularMark)[]>` -> the list,
 *   unchanged (a list OF marked schemas is not itself marked; its element is)
 *
 * Why a filter and not a yes/no question:
 * - The consumer reads as one statement:
 *   `MatchSchema<SkipSelfReference<S>>`, "match the schema, skipping
 *   self-references".
 * - A boolean (`IsSelfReference<S>`) would need `If<Condition, A, B>` to be
 *   read. `If` receives both branches as arguments and computes them, so the
 *   Matcher would run even for the schema that is to be skipped.
 *
 * Note:
 * - This type only filters. The two things the skip achieves are explained
 *   at `ResolveSchema`.
 * - Earlier versions also asked `AnySchema extends S`. `AnySchema` no longer
 *   exists, so that check is gone.
 */
export type SkipSelfReference<S> = S extends CircularMark ? never : S;

// ============================================================================
// LAYER 2: Kind Detectors (Tuple-wrapped to PREVENT distribution)
// ============================================================================

/**
 * A schema comes in exactly three kinds. Each detector below answers `true`
 * for one of them:
 *
 * ```ts
 * const postEntity = schema<Post>().entity('posts', { author: userEntity });
 *
 * postEntity                              // an entity schema  -> IsEntity
 * [postEntity]                            // a list schema     -> IsArray
 * { feed: [postEntity], me: userEntity }  // an object schema  -> IsObject
 * ```
 *
 * What each detector answers:
 *
 *                              IsEntity   IsArray   IsObject
 *   postEntity                 true       false     false
 *   [postEntity]               false      true      false
 *   { feed: [postEntity] }     false      false     true
 *   {}                         false      false     true
 *   interface X { feed: ... }  false      false     true
 *   postEntity | [postEntity]  false      false     false
 *
 * Who asks: `RouteSchema` further down. It asks IsEntity first, then IsArray,
 * then IsObject, and sends the schema to the handler of the first `true`.
 *
 * Why `ExtendsStrict<S, X>` (type-fest) and not a plain `S extends X`:
 * - It asks about `S` AS A WHOLE and gives ONE answer. Written by hand it is
 *   `[S] extends [X] ? true : false`; the brackets are what stop a union from
 *   being taken apart.
 * - A plain `S extends X` would ask a union member by member and join the
 *   answers: `postEntity | [postEntity]` would give `true | false`, which is
 *   `boolean`. The router cannot act on "yes and no".
 * - With `ExtendsStrict`, that union is simply not an entity schema: `false`.
 *   This is the last row of the table. Taking such a union apart is not a
 *   detector's job; `ProcessSchema` does it before the router is asked.
 *
 * Note:
 * - `never` is none of the three kinds: every detector answers `false`.
 */

/**
 * IsEntity<S>
 * -----------
 * Is `S` an entity schema?
 *
 * How it decides:
 * - It looks for the three properties that carry an entity schema's type
 *   parameters: the data type anchor, `key` (the bucket name, a string) and
 *   `definition` (the relations, an object). See `EntitySchemaShape`.
 * - It does not ask "is `S` the `EntitySchema` class?". That keeps the type
 *   engine independent of the class and its methods.
 *
 * Example outcomes:
 * - `IsEntity<typeof postEntity>` -> `true`
 * - `IsEntity<(typeof postEntity)[]>` -> `false` (a list OF entity schemas)
 * - `IsEntity<{ feed: (typeof postEntity)[] }>` -> `false` (no `key`)
 */
export type IsEntity<S> = ExtendsStrict<S, EntitySchemaShape>;

/**
 * IsArray<S>
 * ----------
 * Is `S` a list schema?
 *
 * How it decides:
 * - `UnknownArray` (type-fest) is `readonly unknown[]`: "a list of anything,
 *   writable or readonly". Any array or tuple type fits.
 *
 * Example outcomes:
 * - `IsArray<(typeof postEntity)[]>` -> `true`
 * - `IsArray<readonly (typeof postEntity)[]>` -> `true`
 * - `IsArray<[]>` -> `true` (a list schema without an element schema)
 * - `IsArray<typeof postEntity>` -> `false`
 */
export type IsArray<S> = ExtendsStrict<S, UnknownArray>;

/**
 * EntityOrListSchema
 * ------------------
 * An entity schema or a list schema: the two kinds a plain object schema must
 * not be mistaken for.
 *
 * Why this exists:
 * - In JavaScript an entity schema and a list are objects too. "Is it an
 *   object?" alone cannot tell the third kind from the other two.
 * - So the object test is always asked in two steps: first rule out these
 *   two kinds, then ask for an object. `IsObject` and the three object
 *   handlers (`HandleObject` here, `ResultHandleObject`,
 *   `ExtractHandleObject`) all use this type for the first step.
 */
export type EntityOrListSchema = EntitySchemaShape | UnknownArray;

/**
 * IsObject<S>
 * -----------
 * Is `S` a plain object schema, i.e. field names mapped to schemas?
 *
 * How it decides:
 * 1) Rule-out phase:
 *    `ExtendsStrict<S, EntityOrListSchema>`
 *    - An entity schema or a list is not a plain object schema: `false`.
 *
 * 2) Object phase:
 *    `ExtendsStrict<S, object>`
 *    - Any other object is one.
 *
 * It does not matter how the object schema was written. An object literal,
 * a type alias and an `interface` all count.
 *
 * Example outcomes:
 * - `IsObject<{ feed: (typeof postEntity)[] }>` -> `true`
 * - `IsObject<FeedSchema>` -> `true`, also when `FeedSchema` is declared as
 *   `interface FeedSchema { feed: (typeof postEntity)[] }`
 * - `IsObject<{}>` -> `true` (an object schema with no fields)
 * - `IsObject<typeof postEntity>` -> `false`
 * - `IsObject<(typeof postEntity)[]>` -> `false`
 * - `IsObject<string>` -> `false`
 */
export type IsObject<S> = If<
  ExtendsStrict<S, EntityOrListSchema>,
  false,
  ExtendsStrict<S, object>
>;

// ============================================================================
// LAYER 3: Handlers
// ============================================================================

/**
 * OwnBucketOf<S>
 * --------------
 * The single-bucket record of ONE entity schema: its bucket name, mapped to
 * the dictionary of its normalized entities.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: `Record<bucket name, Dictionary<normalized entity>>`
 *
 * Step-by-step:
 * 1) Name phase:
 *    `S['key']`
 *    - The bucket name, as given to `entity('posts', ...)`.
 *
 * 2) Entity phase:
 *    `NormalizedEntity<InputOf<S>, S['definition']>`
 *    - Takes the entity's data type (`InputOf<S>`) and replaces every
 *      relation the definition names by the id of the related entity.
 *
 * 3) Bucket phase:
 *    `Dictionary<...>`, then `Record<..., ...>`
 *    - A dictionary stores those entities by id.
 *    - The record puts that dictionary under the bucket name.
 *
 * Example:
 * ```ts
 * type Post = { id: string; title: string; author: User; comments: Comment[] };
 *
 * const postEntity = schema<Post>().entity('posts', {
 *   author: userEntity,
 *   comments: [commentEntity]
 * });
 *
 * type Result = OwnBucketOf<typeof postEntity>;
 * // Result:
 * //   Record<'posts', Dictionary<{
 * //     id: string;
 * //     title: string;
 * //     author: string;       // was User, now the user's id
 * //     comments: string[];   // was Comment[], now the comments' ids
 * //   }>>
 * ```
 */
type OwnBucketOf<S extends EntitySchemaShape> = Record<
  S['key'],
  Dictionary<NormalizedEntity<InputOf<S>, S['definition']>>
>;

/**
 * RelatedBucketsOf<S>
 * -------------------
 * The single-bucket records of every entity schema that `S` refers to.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: a union with one record per related entity schema, or `never` if
 *   `S` has no relations
 *
 * Step-by-step:
 * 1) Relations phase:
 *    `S['definition']`
 *    - The relations of `S`: an object schema, field name to schema.
 *
 * 2) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the whole engine again on that object schema. This is where the
 *      walk goes one level deeper.
 *
 * Example, with `postEntity` from `OwnBucketOf`:
 * ```ts
 * // S['definition']:
 * //   { author: typeof userEntity; comments: (typeof commentEntity)[] }
 *
 * type Result = RelatedBucketsOf<typeof postEntity>;
 * // Result:
 * //   | Record<'users', Dictionary<{ id: string; name: string }>>
 * //   | Record<'comments', Dictionary<{ id: string; body: string }>>
 * ```
 *
 * Example outcomes:
 * - `RelatedBucketsOf<typeof userEntity>` -> `never` (no relations)
 */
type RelatedBucketsOf<S extends EntitySchemaShape> = NormalizedEntitiesUnion<
  S['definition']
>;

/**
 * HandleEntity<S>
 * ---------------
 * 1. Entity Handler: everything an entity schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, an entity schema (anything else gives `never`)
 * - Result: the schema's own bucket, plus the buckets of everything it
 *   refers to, as a union of single-bucket records
 *
 * Generic Composition:
 * 1) `OwnBucketOf<S>`: the bucket of this schema.
 * 2) `RelatedBucketsOf<S>`: the buckets reached through its relations.
 *
 * Example, with `postEntity` from `OwnBucketOf`:
 * ```ts
 * type Result = HandleEntity<typeof postEntity>;
 * // Result:
 * //   | Record<'posts', Dictionary<...>>      // OwnBucketOf
 * //   | Record<'users', Dictionary<...>>      // RelatedBucketsOf
 * //   | Record<'comments', Dictionary<...>>   // RelatedBucketsOf
 * ```
 *
 * Note:
 * - `MergeBuckets` later turns this union into one object:
 *   `{ posts: ...; users: ...; comments: ... }`.
 */
type HandleEntity<S> = S extends EntitySchemaShape
  ? OwnBucketOf<S> | RelatedBucketsOf<S>
  : never;

/**
 * HandleArray<S>
 * --------------
 * 2. Array Handler: what a list schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, a list schema (anything else gives `never`)
 * - Result: the buckets of the list's element schema
 *
 * Step-by-step:
 * 1) Element phase:
 *    `IterableElement<S>` (type-fest)
 *    - The schema of ONE element of the list.
 *
 * 2) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the engine on that element schema.
 *
 * A list schema adds no bucket of its own. `[postEntity]` only says "a list of
 * posts"; the buckets are those of `postEntity`.
 *
 * Example outcomes:
 * - `HandleArray<(typeof postEntity)[]>` -> the same records as
 *   `HandleEntity<typeof postEntity>`
 * - `HandleArray<[]>` -> `never` (a list schema without an element schema)
 * - `HandleArray<typeof postEntity>` -> `never` (not a list)
 *
 * Note:
 * - `UnknownArray` (type-fest) is `readonly unknown[]`: "a list of anything",
 *   which also covers readonly tuples (`as const`).
 */
type HandleArray<S> = S extends UnknownArray
  ? NormalizedEntitiesUnion<IterableElement<S>>
  : never;

/**
 * HandleObject<S>
 * ---------------
 * 3. Object Handler: what a plain object schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, a plain object schema (anything else gives `never`)
 * - Result: the buckets of all its field schemas
 *
 * Step-by-step:
 * 1) Values phase:
 *    `ValueOf<S>` (type-fest)
 *    - The schemas of all fields, as one union.
 *
 * 2) Optional phase:
 *    `NonNullable<...>`
 *    - An optional field adds `undefined` to that union. It is removed.
 *
 * 3) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the engine on that union. `ProcessSchema` takes the union apart,
 *      so each field schema is handled on its own.
 *
 * Example:
 * ```ts
 * type S = {
 *   feed: (typeof postEntity)[];
 *   me: typeof userEntity;
 *   maybe?: typeof userEntity;
 * };
 *
 * // 1) Values:   (typeof postEntity)[] | typeof userEntity | undefined
 * // 2) Optional: (typeof postEntity)[] | typeof userEntity
 * // 3) Walk:     the records of `posts` and of everything a post refers to,
 * //              and the record of `users`
 * ```
 *
 * Why an entity schema and a list are ruled out first:
 * - The router computes this handler for EVERY schema, also for an entity
 *   schema (see `RouteSchema`).
 * - An entity schema is an object too. Without the first check, this handler
 *   would walk the members of the class as if they were fields of a schema.
 * - It is the same two-step test `IsObject` uses (see `EntityOrListSchema`).
 *
 * Why an open field list is skipped:
 * - `string extends keyof S` is true for an object schema that is only known
 *   as "some fields" (`ObjectSchemaNode` itself, or a `Record<string, ...>`).
 *   It has no finite list of fields to walk, so it contributes no buckets.
 *
 * Example outcomes:
 * - `HandleObject<{}>` -> `never` (no fields, so no buckets)
 * - `HandleObject<typeof postEntity>` -> `never` (not a plain object schema)
 * - `HandleObject<ObjectSchemaNode>` -> `never` (an open field list)
 */
type HandleObject<S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? string extends keyof S
      ? never
      : NormalizedEntitiesUnion<NonNullable<ValueOf<S>>>
    : never;

// ============================================================================
// LAYER 4: Matcher (Sequential Resolution)
// ============================================================================

/**
 * RouteSchema<S, OnEntity, OnArray, OnObject>
 * -------------------------------------------
 * Picks ONE of three ready-made results, depending on the kind of `S`.
 *
 * Contract:
 * - Input: `S`, a single schema, and one result per kind of schema
 * - Result: `OnEntity`, `OnArray` or `OnObject`; `never` if `S` is none of
 *   the three kinds
 *
 * Step-by-step:
 * 1) `If<IsEntity<S>, OnEntity, ...>`
 *    - `S` is an entity schema -> `OnEntity`. Otherwise go on.
 *
 * 2) `If<IsArray<S>, OnArray, ...>`
 *    - `S` is a list schema -> `OnArray`. Otherwise go on.
 *
 * 3) `If<IsObject<S>, OnObject, never>`
 *    - `S` is a plain object schema -> `OnObject`. Otherwise `never`.
 *
 * Example outcomes:
 * - `RouteSchema<typeof postEntity, 'entity', 'list', 'object'>` -> `'entity'`
 * - `RouteSchema<(typeof postEntity)[], 'entity', 'list', 'object'>`
 *   -> `'list'`
 * - `RouteSchema<{ feed: (typeof postEntity)[] }, 'entity', 'list', 'object'>`
 *   -> `'object'`
 * - `RouteSchema<string, 'entity', 'list', 'object'>` -> `never`
 * - `RouteSchema<typeof postEntity | (typeof postEntity)[], ...>` -> `never`
 *   (a union is none of the three kinds; see `ProcessSchema`)
 *
 * The router only CHOOSES. It does not compute:
 * - The three results are passed in as arguments, so the compiler works out
 *   all three for every schema before the router picks one.
 * - That is why every handler answers `never` for a schema that is not its
 *   kind, and why a handler must never walk a schema of another kind.
 *
 * Why this order:
 * - For a real schema at most one detector says `true`, so the order does not
 *   matter. It decides only for a hand-written type that fits two kinds, for
 *   example `{ key: 'x'; definition: {} }`, which is taken as an entity.
 *
 * The same router is used three times, each time with its own handlers:
 * for the buckets (`MatchSchema`, below), for the normalized result
 * (`types.result.ts`) and for the input type (`types.input.ts`).
 */
// prettier-ignore
export type RouteSchema<S, OnEntity, OnArray, OnObject> = 
  If<IsEntity<S>, OnEntity,
  If<IsArray<S>,  OnArray,
  If<IsObject<S>, OnObject,
  never>>>;

/**
 * MatchSchema<S>
 * --------------
 * The buckets ONE schema contributes, whatever its kind.
 *
 * Contract:
 * - Input: `S`, a single schema
 * - Result: a union of single-bucket records
 *
 * Generic Composition:
 * 1) `HandleEntity<S>`, `HandleArray<S>`, `HandleObject<S>`: one result per
 *    kind. Two of the three are `never`, because `S` is of one kind only.
 * 2) `RouteSchema`: returns the result that belongs to the kind of `S`.
 *
 * Example outcomes:
 * - `MatchSchema<typeof postEntity>` -> the records of `posts`, `users` and
 *   `comments` (from `HandleEntity`)
 * - `MatchSchema<(typeof postEntity)[]>` -> the same records (from
 *   `HandleArray`)
 */
type MatchSchema<S> = RouteSchema<
  S,
  HandleEntity<S>,
  HandleArray<S>,
  HandleObject<S>
>;

/**
 * ResolveSchema<S>
 * ----------------
 * Route ONE schema: skip a self-reference, send everything else through the
 * Matcher.
 *
 * Contract:
 * - Input: `S`, a single schema (not a union; `ProcessSchema` splits unions
 *   before it calls this type)
 * - Result: the single-bucket records `S` leads to, or `never` for a
 *   self-reference
 *
 * Step-by-step:
 * 1) Skip phase:
 *    `SkipSelfReference<S>`
 *    - A schema carrying the circular mark becomes `never`.
 *    - Every other schema is handed on unchanged.
 *
 * 2) Route phase:
 *    `MatchSchema<...>`
 *    - A schema goes to the handler for its kind (entity, array, object).
 *    - `never` has nothing to route: `MatchSchema<never>` is `never`, and the
 *      definition of the skipped schema is not walked.
 *
 * Edge case — self-reference built with `define`:
 * - A schema refers to itself through `define(self => ...)`. Inside that
 *   callback, `self` is the schema as it was BEFORE this `define` call, plus
 *   the circular mark (`this & CircularMark`).
 * - That marked copy is outdated: its definition does not yet contain the
 *   relation that is being defined.
 * - Routing it would add a second, wrong shape for the same bucket, one in
 *   which the self-relation is still nested objects instead of ids.
 * - So a marked schema is skipped: `SkipSelfReference<S>` is `never`, and so
 *   is the result. The bucket is not lost; it comes from the unmarked schema.
 *
 * Example:
 * ```ts
 * type Comment = { id: string; body: string; replies?: Comment[] };
 *
 * const commentEntity = schema<Comment>()
 *   .entity('comments', {})
 *   .define(self => ({ replies: [self] }));
 *
 * // The definition of `commentEntity`:
 * //   { replies: (EntitySchema<Comment, 'comments', {}> & CircularMark)[] }
 * // The marked copy still has the definition `{}`: it knows no `replies`.
 *
 * // With the skip:
 * //   comments: Dictionary<{ id: string; body: string; replies?: string[] }>
 *
 * // Without the skip, the marked copy contributes a second shape:
 * //   comments:
 * //     | Dictionary<{ id: string; body: string; replies?: string[] }>
 * //     | Dictionary<{ id: string; body: string; replies?: Comment[] }>
 * ```
 *
 * Edge case — a schema type that contains ITSELF:
 * - `define()` does not produce such a type, but one can be written by hand:
 *     interface CommentSchema extends EntitySchema<
 *       Comment, 'comments', { replies: (CommentSchema & CircularMark)[] }
 *     > {}
 * - Without the skip, such a type would be walked forever (TS2589,
 *   "excessively deep"). The mark ends the walk: the marked schema becomes
 *   `never` before it reaches the Matcher.
 * - Result: `comments: Dictionary<{ ...; replies?: string[] }>`.
 *
 * Note:
 * - Use it through `ProcessSchema`. Given a union directly, the Layer 2
 *   detectors would judge that union as a whole (see `ProcessSchema`).
 */
type ResolveSchema<S> = MatchSchema<SkipSelfReference<S>>;

/**
 * ProcessSchema<S>
 * ----------------
 * Route a schema through the Matcher, across a schema type `S`.
 *
 * Non-union vs union behavior:
 * - If `S` is a single schema (non-union), no special distribution is needed:
 *   this evaluates once as `ResolveSchema<S>`.
 * - If `S` is a union of variants (`A | B | ...`), distribution is required so
 *   each variant is evaluated independently and the results are re-unioned:
 *   `ResolveSchema<A> | ResolveSchema<B> | ...`.
 *
 * Why distribution matters for unions:
 * - The fields of an entity definition arrive here as ONE union. For
 *   `{ author: userEntity, tags: [tagEntity] }` that union is
 *   `EntitySchema<User> | EntitySchema<Tag>[]`.
 * - Different variants need different handlers (entity, array, object).
 * - The Layer 2 detectors are tuple-wrapped and judge a union as a whole: it
 *   is not an entity, not an array and not an object, so the Matcher answers
 *   `never` and the `users` and `tags` buckets are lost.
 * - The schema must be routed per variant and then re-unioned.
 *
 * Example:
 * ```ts
 * type FieldSchemas = EntitySchema<User> | EntitySchema<Tag>[];
 *
 * type Result = ProcessSchema<FieldSchemas>;
 * // Result:
 * //   | Record<'users', Dictionary<...>>   // from EntitySchema<User>
 * //   | Record<'tags', Dictionary<...>>    // from EntitySchema<Tag>[]
 * ```
 *
 * Distributive conditional (TypeScript pattern):
 * - `S extends unknown ? ... : never` is the pattern explained in full at
 *   `KeysOfUnion` in `utils/type-utils` (Trigger, Effect, Why `unknown`).
 *
 * Note:
 * - `NormalizedResult` and `ExtractInputType` distribute in the same way.
 */
type ProcessSchema<S> =
  // Union distribution: evaluated once per union member.
  S extends unknown
    ? // Route this one schema.
      ResolveSchema<S>
    : never;

// ============================================================================
// LAYER 5: Public API
// ============================================================================

/**
 * NormalizedEntitiesUnion<S>
 * --------------------------
 * The entry point of the walk: every bucket a schema reaches, as a union of
 * single-bucket records.
 *
 * It is also what the handlers call to go one level deeper, so this is the
 * type the walk keeps coming back to.
 *
 * The result is NOT a single combined type but a union of many dictionary
 * types. For instance, for `NormalizedEntitiesUnion<[typeof postEntity]>` we
 * get:
 *
 *   { posts: Dictionary<...> }
 *   |
 *   { users: Dictionary<...> }
 *   |
 *   { comments: Dictionary<...> }
 *
 * `NormalizedEntities` later merges those into one object that contains every
 * entity bucket side by side.
 *
 * Some schema:
 * - A schema that is only known as `SchemaNode` names no buckets: `never`.
 *   The check comes first and is a plain conditional, so the walk is not
 *   started for it (see `IsWideSchema` in `./types.common`).
 *
 * Note:
 * - There is no `S extends ...` constraint. `S` may be anything; a type that
 *   is not a schema simply yields `never`.
 */
export type NormalizedEntitiesUnion<S> =
  IsWideSchema<S> extends true ? never : ProcessSchema<S>;

/**
 * NormalizedEntities<S>
 * ---------------------
 * Produces a single consolidated entity dictionary from a union of
 * possible dictionaries.
 *
 * In simpler terms: during normalization, each part of the schema can
 * contribute its own "bucket" of entities. By the end, we want a combined
 * structure, e.g. for two posts by two users, one of them with a comment:
 *
 *   {
 *     users: {
 *       'u1': { id: 'u1', name: 'Jane' },
 *       'u2': { id: 'u2', name: 'Bob' }
 *     },
 *     comments: {
 *       'c1': { id: 'c1', body: 'Nice post' }
 *     },
 *     posts: {
 *       'p1': {
 *         id: 'p1', title: 'My Great Post', author: 'u1', comments: ['c1']
 *       },
 *       'p2': { id: 'p2', title: 'Second Post', author: 'u2', comments: [] }
 *     }
 *   }
 *
 * - `NormalizedEntitiesUnion<S>`: Walks the schema and yields one
 *   single-bucket record per entity schema it reaches:
 *   `{ users: Dict } | { posts: Dict }`.
 * - `MergeBuckets`: Turns that union into one clean, readable object
 *   `{ users: Dict, posts: Dict }` (see `./types.buckets`).
 *
 * Some schema:
 * - For a schema that is only known as `SchemaNode` the buckets are not known
 *   statically. The result is `Entities`: some buckets of some objects.
 *
 * Example outcomes:
 * - `NormalizedEntities<[typeof postEntity]>` ->
 *   `{ posts: ...; users: ...; comments: ... }`
 * - `NormalizedEntities<SchemaNode>` -> `Entities`
 * - `NormalizedEntities<{}>` -> `{}` (a schema that reaches no entity)
 */
export type NormalizedEntities<S> =
  IsWideSchema<S> extends true
    ? Entities
    : MergeBuckets<NormalizedEntitiesUnion<S>>;
