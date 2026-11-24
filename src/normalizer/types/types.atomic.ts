import { If, IterableElement, ValueOf } from 'type-fest';
import { NormalizedEntity } from './types.result';
import { CircularMark, Dictionary, Entities } from './types.common';
import type { MergeBuckets } from './types.buckets';
import type { EntitySchemaShape, InputOf } from './types.shape';

// ============================================================================
// LAYER 1: Guards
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
type SkipSelfReference<S> = S extends CircularMark ? never : S;

// ============================================================================
// LAYER 2: Kind Detectors (Tuple-wrapped to PREVENT distribution)
// ============================================================================

/**
 * `true` when `S` has the three properties that carry an entity schema's type
 * parameters (see `EntitySchemaShape`).
 *
 * It asks for those properties and not for the `EntitySchema` class, so the
 * type engine does not depend on the class and its methods.
 */
export type IsEntity<S> = [S] extends [EntitySchemaShape] ? true : false;

export type IsArray<S> = [S] extends [readonly unknown[]] ? true : false;

export type IsObject<S> = [S] extends [Record<string, unknown>] ? true : false;

// ============================================================================
// LAYER 3: Handlers
// ============================================================================

// 1. Entity Handler
// type HandleEntity<S> =
//   S extends EntitySchema<infer Input, infer Key, infer Definition>
//     ?
//         | Record<Key, Dictionary<NormalizedEntity<Input, Definition>>>
//         | NormalizedEntitiesUnion<Definition> // Recursively process its definition!
//     : never;

type HandleEntity<S> = S extends EntitySchemaShape
  ?
      | Record<
          S['key'],
          Dictionary<NormalizedEntity<InputOf<S>, S['definition']>>
        >
      | NormalizedEntitiesUnion<S['definition']>
  : never;

/**
 * 2. Array Handler
 * We use `readonly unknown[]` instead of `Array<any>`.
 * This is the safest way to describe "an array of literally anything",
 * and it also gracefully handles read-only tuples (e.g., `as const`).
 */
type HandleArray<S> = S extends readonly unknown[]
  ? NormalizedEntitiesUnion<IterableElement<S>>
  : never;

/**
 * 3. Object Handler
 * We use `Record<string, unknown>` instead of `Record<string, any>`.
 * This safely says "an object with string keys, and values of some unknown type."
 */
type HandleObject<S> =
  S extends Record<string, unknown>
    ? NormalizedEntitiesUnion<NonNullable<ValueOf<S>>>
    : never;

type HandleArrayPure<S> =
  S extends Array<infer ElementSchema>
    ? NormalizedEntitiesUnion<ElementSchema>
    : never;

/**
 * 3. Object Handler
 * Uses `NonNullable` to throw away `undefined` (from optional properties)
 * without needing to know what an "AnySchema" is!
 */
type HandleObjectPure<S> =
  S extends Record<string, infer ValueSchema>
    ? NormalizedEntitiesUnion<NonNullable<ValueSchema>>
    : never;

// ============================================================================
// LAYER 4: Matcher (Sequential Resolution)
// ============================================================================

/**
 * Order matters here!
 * An EntitySchema is technically an Object, and an Array is technically an Object.
 * By checking Entity -> Array -> Object, we guarantee correct routing.
 */

/**
 * A universal router that takes a Schema `S` and strictly routes it to the
 * correct Handler based on our structural detectors.
 *
 * This completely eliminates nested `If` statements from the rest of the codebase!
 */
// prettier-ignore
export type RouteSchema<S, OnEntity, OnArray, OnObject> = 
  If<IsEntity<S>, OnEntity,
  If<IsArray<S>,  OnArray,
  If<IsObject<S>, OnObject,
  never>>>;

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
 * Notice we removed `<S extends AnySchema>`.
 * It can just accept `<S>`, and the Layers will naturally filter out invalid data!
 */
export type NormalizedEntitiesUnion<S> = ProcessSchema<S>;

/**
 * NormalizedEntities<S>
 * ---------------------
 * Produces a single consolidated entity dictionary from a union of
 * possible dictionaries.
 *
 * - `NormalizedEntitiesUnion<S>`: Walks the schema and yields one
 *   single-bucket record per entity schema it reaches:
 *   `{ users: Dict } | { posts: Dict }`.
 * - `MergeBuckets`: Turns that union into one clean, readable object
 *   `{ users: Dict, posts: Dict }` (see `./types.buckets`).
 */
export type NormalizedEntities<S> = MergeBuckets<NormalizedEntitiesUnion<S>>;
