import { EntitySchema } from './entity-v2';
import type {
  EntityId,
  EntitySchemaNode,
  SchemaArrayNode,
  SchemaNode
} from './types';

/**
 * Determines whether a given value qualifies as an EntityId.
 *
 * An EntityId is defined as either a string or a number. This function serves
 * as a type guard, allowing TypeScript to narrow the type of the value when
 * this function returns `true`.
 *
 * @param v - The value to test.
 * @returns `true` if the value is a string or number, otherwise `false`.
 */
export const isEntityId = (v: unknown): v is EntityId => {
  const t = typeof v; // Determine the type of the value
  return t === 'string' || t === 'number';
};

/**
 * Checks if a given value is a non-null object.
 *
 * In JavaScript, `typeof null` returns 'object', so an additional truthiness
 * check is needed. This function ensures that the value is an object and not
 * null. It acts as a type guard, enabling safer object operations.
 *
 * @param v - The value to test.
 * @returns `true` if the value is an object and not null, otherwise `false`.
 */
export const isObject = (v: unknown): v is object => {
  return typeof v === 'object' && Boolean(v); // Boolean(v) ensures v is not null or falsy
};

/**
 * Determines whether a given value is an entity schema.
 *
 * Uses `instanceof`, so it accepts any value and can be used both to narrow a
 * `SchemaNode` and to probe an arbitrary value.
 *
 * @param v - The value to test.
 * @returns `true` if the value is an instance of EntitySchema, otherwise `false`.
 */
export const isEntitySchema = (v: unknown): v is EntitySchemaNode => {
  return v instanceof EntitySchema;
};

/**
 * Determines whether a schema node is a list schema (`[elementSchema]`).
 *
 * A dedicated guard instead of a bare `Array.isArray(schema)`: the built-in is
 * declared as `arg is any[]`, which does not narrow a readonly array out of a
 * union and lets `any` into the element type.
 *
 * @param schema - The schema node to test.
 * @returns `true` if the node is an array schema, otherwise `false`.
 */
export const isArraySchema = (schema: SchemaNode): schema is SchemaArrayNode => {
  return Array.isArray(schema);
};

/**
 * Checks if a given value is non-null and non-undefined.
 *
 * This function acts as a type guard to filter out `null` and `undefined`
 * values. It is particularly useful in array filtering and other operations
 * where you want to ensure that a value is present.
 *
 * @param item - The value to test.
 * @returns `true` if the value is neither `null` nor `undefined`, otherwise
 * `false`.
 */
export const nonNullable = <T>(item: T): item is NonNullable<T> => {
  return item !== undefined && item !== null;
};
