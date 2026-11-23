import { Simplify, UnionToIntersection, ValueOf } from 'type-fest';
import { EntitySchema } from '../entity-v2';

// ============================================================================
// BASE TYPES & UTILS
// ============================================================================

export type Dictionary<T> = { [id: string]: T | undefined };
export type EntityId = string | number;
export type CircularMark = { __mark: 'circular' };
export type Entities = Record<string, Dictionary<object>>;

// ============================================================================
// SCHEMA INPUT DEFINITIONS
// ============================================================================

/**
 * Maps entity fields to sub-schemas, filtering out primitives.
 */
export type EntitySchemaDefinition<T> = {
  [K in keyof T as [NonNullable<T[K]>] extends [object] ? K : never]?: Schema<
    T[K]
  >;
};

/**
 * Top-level schema generator based on raw data type T.
 */
type ProcessSchemaType<U> = [U] extends [readonly (infer Element)[]]
  ? Array<Schema<Element>>
  : [U] extends [object]
    ? EntitySchema<U, string> | EntitySchemaDefinition<U>
    : never;

export type Schema<T> = ProcessSchemaType<NonNullable<T>>;

// ============================================================================
// THE NATIVELY LAZY TYPE ENGINE (No eager generic helpers!)
// ============================================================================

/**
 * 1. ExtractInputType
 * Mathematically reverses a schema to determine the original input type.
 */
export type ExtractInputType<S> = S extends unknown // Distribution Door
  ? [S] extends [EntitySchema<infer Input, infer _Key, infer _Def>]
    ? Input
    : [S] extends [readonly (infer Element)[]]
      ? ExtractInputType<Element>[]
      : [S] extends [Record<string, unknown>]
        ? { [K in keyof S]: ExtractInputType<S[K]> }
        : never
  : never;

/**
 * 2. NormalizedEntitiesUnion
 * Builds the database bucket structures.
 * Lazily evaluates CircularMark FIRST to instantly kill infinite recursion!
 */
export type NormalizedEntitiesUnion<S> = S extends unknown
  ? S extends CircularMark
    ? never // KILL SWITCH: Stops infinite recursion safely
    : [S] extends [EntitySchema<infer Input, infer Key, infer Definition>]
      ?
          | Record<Key, Dictionary<NormalizedEntity<Input, Definition>>>
          | NormalizedEntitiesUnion<Definition>
      : [S] extends [readonly (infer Element)[]]
        ? NormalizedEntitiesUnion<Element>
        : [S] extends [Record<string, unknown>]
          ? NormalizedEntitiesUnion<NonNullable<ValueOf<S>>>
          : never
  : never;

/**
 * 3. NormalizedResult
 * Replaces nested objects with their String IDs.
 */
export type NormalizedResult<I, S> = I extends object
  ? S extends unknown
    ? [S] extends [EntitySchema<infer _I, infer _K, infer _D>]
      ? EntityIdType<S>
      : [S] extends [readonly (infer ElementSchema)[]]
        ? I extends readonly (infer Item)[]
          ? NormalizedResult<Item, ElementSchema>[]
          : never
        : [S] extends [Record<string, unknown>]
          ? {
              [K in keyof I]: K extends keyof S
                ? NormalizedResult<I[K], NonNullable<S[K]>>
                : I[K];
            }
          : never
    : never
  : I;

// ============================================================================
// EXTRACTORS & PUBLIC API
// ============================================================================

/**
 * Extracts the `id` property type from an EntitySchema's Input safely.
 */
// export type EntityIdType<E> =
//   E extends EntitySchema<infer Input, infer _Key, infer _Definition>
//     ? Input extends { id: infer Id }
//       ? Id
//       : never
//     : never;

// Phantom
export type EntityIdType<E> = E extends { _Input: infer Input }
  ? Input extends { id: infer Id }
    ? Id
    : never
  : never;

/**
 * Represents the final shape of a SINGLE entity after normalization.
 */
export type NormalizedEntity<Input extends object, Definition> = Simplify<
  NormalizedResult<Input, Definition> & { id: EntityId }
>;

/**
 * The user-facing normalized entity type derived from an EntitySchema class.
 */
export type EntityType<E> =
  E extends EntitySchema<infer Input, infer _Key, infer Definition>
    ? NormalizedEntity<Input, Definition>
    : never;

/**
 * Produces a single consolidated entity dictionary from a union.
 */
export type NormalizedEntities<S> = Simplify<
  UnionToIntersection<NormalizedEntitiesUnion<S>>
>;

/**
 * Represents the complete normalized output payload.
 */
export type NormalizedData<I, S> = {
  result: NormalizedResult<I, S>;
  entities: NormalizedEntities<S>;
};
