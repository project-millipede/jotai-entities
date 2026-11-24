// ============================================================================
// LAYER 3: Input Extraction Handlers
// ============================================================================

import { RouteSchema } from './types.atomic';
import type { EntitySchemaShape, InputOf } from './types.shape';

/**
 * The data type an entity schema describes, read from the schema's
 * compile-time anchor (see `InputOf`).
 */
type ExtractHandleEntity<S> = S extends EntitySchemaShape ? InputOf<S> : never;

/**
 * Extracts the element schema, recursively processes it, and wraps it in an Array.
 */
type ExtractHandleArray<S> = S extends readonly (infer ElementSchema)[]
  ? ExtractInputType<ElementSchema>[]
  : never;

/**
 * Iterates through object keys and recursively extracts the underlying data shapes.
 */
type ExtractHandleObject<S> =
  S extends Record<string, unknown>
    ? { [K in keyof S]: ExtractInputType<S[K]> }
    : never;

// ============================================================================
// LAYER 4: Input Extraction Matcher
// ============================================================================

/**
 * Reuses the EXACT SAME Layer 2 Detectors (`IsEntity`, `IsArray`, `IsObject`)
 * that we built for the Normalizer!
 */
type ProcessExtractInput<S> = RouteSchema<
  S,
  ExtractHandleEntity<S>,
  ExtractHandleArray<S>,
  ExtractHandleObject<S>
>;

// ============================================================================
// LAYER 5: Public API for Extraction
// ============================================================================

/**
 * ExtractInputType<S>
 * -------------------
 * Mathematically reverses a schema to determine the original input type it represents.
 *
 * Union distribution:
 * Uses `S extends unknown` to distribute the conditional over union members,
 * evaluating each schema variant independently
 * (e.g., if a schema is `UserSchema | PostSchema`, it extracts `User | Post`).
 */
export type ExtractInputType<S> = S extends unknown
  ? ProcessExtractInput<S>
  : never;
