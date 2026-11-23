import { EntitySchema } from '../entity-v2';

export type Dictionary<T> = {
  [id: string]: T | undefined;
};

export type EntityId = string | number;

export type CircularMark = { __mark: 'circular' };

/**
 * Entities
 * --------
 * Represents a collection of normalized entities.
 *
 * Details:
 * - The outer Record maps a string (typically an entity key or type) to a
 *   dictionary.
 * - The inner Dictionary maps entity IDs (as strings) to entity objects.
 *
 * This type is used to store and access entities after normalization.
 */
export type Entities = Record<string, Dictionary<object>>;

/**
 * EntitySchemaDefinition<T>
 * -------------------------
 * A mapping from an entity’s fields to sub-schemas.
 *
 * - `as [NonNullable<T[K]>] extends [object] ? K : never`: Filters out primitive
 *   properties (strings, numbers) so they don't clutter the IDE autocomplete.
 */
export type EntitySchemaDefinition<T> = {
  [K in keyof T as [NonNullable<T[K]>] extends [object] ? K : never]?: Schema<
    T[K]
  >;
};

/**
 * Core logic for determining the schema shape based on a non-nullable object `U`.
 *
 * 1. If it's an Array, return an Array of Schemas.
 * 2. If it's an Object, return either an EntitySchema or an inline object schema.
 */
type ProcessSchemaType<U> = [U] extends [readonly (infer Element)[]]
  ? Array<Schema<Element>>
  : [U] extends [object]
    ? EntitySchema<U, string> | EntitySchemaDefinition<U>
    : never;

/**
 * Schema<T>
 * ---------
 * The top-level schema type.
 *
 * It instantly strips away `null` and `undefined` from `T`,
 * then passes the clean type into our core schema processor.
 */
export type Schema<T> = ProcessSchemaType<NonNullable<T>>;
