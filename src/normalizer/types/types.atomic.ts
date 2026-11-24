import { If, IterableElement, ValueOf } from 'type-fest';
import { EntitySchema } from '../entity-v2';
import { NormalizedEntity } from './types.result';
import { CircularMark, Dictionary, Entities } from './types.common';
import type { MergeBuckets } from './types.buckets';

// ============================================================================
// LAYER 1: Guards
// ============================================================================

/**
 * Prevents infinite recursion by checking if the schema is marked as circular.
 * (Since we deleted `AnySchema`, we no longer need the `AnySchema extends S` check!)
 */
type IsBlocked<S> = S extends CircularMark ? true : false;

// ============================================================================
// LAYER 2: Kind Detectors (Tuple-wrapped to PREVENT distribution)
// ============================================================================

/**
 * Because EntitySchema is a class with constraints (Input extends object),
 * we use `infer` to capture its generics dynamically.
 * If it matches the class signature, it safely returns `true`.
 */
export type IsEntity<S> = [S] extends [EntitySchema<infer I, infer K, infer D>]
  ? true
  : false;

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

type HandleEntity<S> =
  S extends EntitySchema<infer Input, infer Key, infer Definition>
    ?
        | Record<Key, Dictionary<NormalizedEntity<Input, Definition>>> // <-- Used right here!
        | NormalizedEntitiesUnion<Definition>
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
 * 1) Check phase:
 *    `IsBlocked<S>`
 *    - Does `S` carry the circular mark?
 *
 * 2) Skip phase:
 *    `If<..., never, ...>`
 *    - A marked schema yields `never`. It is not routed.
 *
 * 3) Route phase:
 *    `MatchSchema<S>`
 *    - Every other schema goes to the handler for its kind (entity, array,
 *      object).
 *
 * Edge case — self-reference:
 * - A schema refers to itself through `define(self => ...)`. Inside that
 *   callback, `self` is the schema as it was BEFORE this `define` call, plus
 *   the circular mark (`this & CircularMark`).
 * - That marked copy is outdated: its definition does not yet contain the
 *   relation that is being defined.
 * - Routing it would add a second, wrong shape for the same bucket, one in
 *   which the self-relation is still nested objects instead of ids.
 * - So a marked schema is skipped: `IsBlocked<S>` is `true` and the result is
 *   `never`. The bucket is not lost; it comes from the unmarked schema.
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
 * Note:
 * - Use it through `ProcessSchema`. Given a union directly, the Layer 2
 *   detectors would judge that union as a whole (see `ProcessSchema`).
 */
type ResolveSchema<S> = If<IsBlocked<S>, never, MatchSchema<S>>;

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
