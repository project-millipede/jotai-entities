// ============================================================================
// Entity ID Extractor (Safely typed, no `any`)
// ============================================================================

import { If, Simplify } from 'type-fest';
import {
  IsArray,
  IsEntity,
  IsObject,
  NormalizedEntities,
  RouteSchema
} from './types.atomic';
import { EntitySchema } from '../entity-v2';
import { EntityId } from './types.common';

// ============================================================================
// Entity ID Extractor (Constraint-safe for the Class!)
// ============================================================================

/**
 * Extracts the `id` property type from an EntitySchema's Input.
 * We use `infer` for ALL generics (Input, Key, Definition) so we don't
 * violate the class's internal constraints!
 */
export type EntityIdType<E> =
  E extends EntitySchema<infer Input, infer Key, infer Definition>
    ? Input extends { id: infer Id }
      ? Id
      : never
    : never;

// ============================================================================
// LAYER 3: Result Handlers (Replaces the old intermediate types)
// ============================================================================

/**
 * Result Array Handler
 * Replaces `NormalizedArrayResult`.
 * Safely uses `infer` to extract both the Input Array Item and the Schema Element,
 * completely eliminating `S[0]`!
 */
type ResultHandleArray<I, S> = I extends readonly (infer Item)[]
  ? S extends readonly (infer ElementSchema)[]
    ? NormalizedResult<Item, ElementSchema>[]
    : never
  : never;

/**
 * Result Object Handler
 * Replaces `NormalizedObjectResult`.
 * Iterates through the Input object. If the Schema has a matching key, we normalize it.
 * Uses `NonNullable` to safely handle optional properties instead of `AnySchema`.
 */
type ResultHandleObject<I, S> =
  S extends Record<string, unknown>
    ? {
        [K in keyof I]: K extends keyof S
          ? NormalizedResult<I[K], NonNullable<S[K]>>
          : I[K]; // If schema doesn't care about this key, keep the original data
      }
    : never;

// ============================================================================
// LAYER 4: Matcher for Results
// ============================================================================

/**
 * Uses the exact same Detectors (`IsEntity`, `IsArray`, `IsObject`) we built earlier!
 * Sequentially routes the input and schema to the correct handler.
 */
type ProcessNormalizedResult<I, S> = RouteSchema<
  S,
  EntityIdType<S>,
  ResultHandleArray<I, S>,
  ResultHandleObject<I, S>
>;

// ============================================================================
// The Singular Entity Shape
// ============================================================================

/**
 * NormalizedEntity<Input, Definition>
 * -------------------------------------
 * Represents the final shape of a SINGLE entity after normalization.
 *
 * - Takes the raw `Input` data and runs it through `NormalizedResult` to
 *   replace nested entity relations with string IDs.
 * - Appends `{ id: EntityId }` to guarantee the entity has an ID.
 * - Uses `Simplify` to flatten the intersection so developers see a
 *   perfectly clean, readable object in their IDE tooltips!
 */
export type NormalizedEntity<Input extends object, Definition> = Simplify<
  NormalizedResult<Input, Definition> & { id: EntityId }
>;

/**
 * EntityType<E>
 * -------------
 * The user-facing normalized entity type derived from an EntitySchema class.
 *
 * Uses `infer` to pull the `Input` and `Definition` generics directly out of
 * the class without relying on `any` or `AnyEntitySchema`.
 */
export type EntityType<E> =
  E extends EntitySchema<infer Input, string, infer Definition>
    ? NormalizedEntity<Input, Definition>
    : never;

// ============================================================================
// LAYER 5: Public API
// ============================================================================

/**
 * NormalizedResult<I, S>
 * ----------------------
 * The entry point for normalizing an input object.
 *
 * 1. If `I` is not an object (e.g., string, number), return it as-is.
 * 2. Union distribution: `S extends unknown` evaluates each schema variant
 *    independently.
 * 3. We pass it into our `ProcessNormalizedResult` matcher.
 */
export type NormalizedResult<I, S> = I extends object
  ? S extends unknown // Union distribution
    ? ProcessNormalizedResult<I, S>
    : never
  : I;

/**
 * NormalizedData<I, S>
 * --------------------
 * Represents the complete normalized output.
 *
 * It consists of:
 *   - `result`: The normalized version of the input `I` based on the schema `S`.
 *               (e.g., An array of string IDs, or a single string ID).
 *   - `entities`: The consolidated database of all extracted entities.
 */
export type NormalizedData<I, S> = {
  result: NormalizedResult<I, S>;
  entities: NormalizedEntities<S>;
};
