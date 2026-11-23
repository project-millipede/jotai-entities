import { EntitySchema } from './entity-v2';
// import { AnyEntitySchema, EntityId } from './types';
import { EntityId } from './types';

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
 * Determines whether a given value is an instance of EntitySchema.
 *
 * This function uses the `instanceof` operator to verify that the value is constructed from
 * the EntitySchema class. As a type guard, it narrows the type to AnyEntitySchema when true.
 *
 * @param v - The value to test.
 * @returns `true` if the value is an instance of EntitySchema, otherwise `false`.
 */
// export const isEntitySchema = (v: unknown): v is AnyEntitySchema => {
//   return v instanceof EntitySchema;
// };

/**
 * Determines whether a given value is an instance of EntitySchema.
 *
 * This function uses the `instanceof` operator to verify that the value is constructed from
 * the EntitySchema class. As a type guard, it safely narrows the type to an EntitySchema
 * of generic objects and string keys, completely avoiding `any`.
 *
 * @param v - The value to test.
 * @returns `true` if the value is an instance of EntitySchema, otherwise `false`.
 */
export const isEntitySchema = (
  v: unknown
): v is EntitySchema<object, string> => {
  return v instanceof EntitySchema;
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
