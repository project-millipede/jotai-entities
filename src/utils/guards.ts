/**
 * Checks whether a value is an array.
 *
 * Use this instead of a bare `Array.isArray`: the built-in narrows an
 * `unknown` value to `any[]`, which silently switches off type checking for
 * every element read afterwards. This guard narrows to `unknown[]`, so each
 * element still has to be checked before use.
 *
 * It deliberately takes no type parameter. The element type is not validated
 * at runtime, so a caller-supplied one would be a cast in disguise.
 *
 * @param value  Value to test.
 * @returns      `true` if `value` is an array.
 */
export function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/**
 * Determines whether a value is a "plain object" (a simple POJO / dictionary
 * object).
 *
 * A value is considered plain if all of the following are true:
 * 1. It is not `null`.
 * 2. `typeof value === "object"`.
 * 3. Its prototype is either:
 *    - `Object.prototype` (typical object literals / `new Object()`), or
 *    - `null` (objects created via `Object.create(null)`).
 *
 * As a result, this returns `false` for common non-plain objects such as:
 * - Arrays
 * - Dates
 * - Maps and Sets
 * - Class instances
 * - Errors, RegExps, DOM nodes, and other host/boxed objects
 *
 * TypeScript:
 * - This function is a **type guard** because it returns a type predicate
 *   (`value is ...`).
 * - When it returns `true`, TypeScript will narrow `value` to
 *   `Record<PropertyKey, unknown>` in that branch.
 * - It deliberately takes no type parameter. The property values are not
 *   validated at runtime, so a caller-supplied value type would be a cast in
 *   disguise; each value has to be checked before use.
 *
 * @param value
 *   The value to test.
 * @returns
 *   `true` if `value` is a plain object; otherwise `false`.
 */
export function isPlainObject(
  value: unknown
): value is Record<PropertyKey, unknown> {
  if (typeof value !== 'object' || value === null) return false;

  // `Reflect.getPrototypeOf` is typed `object | null`.
  // `Object.getPrototypeOf` does the same for an object but is typed `any`.
  const proto = Reflect.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

/**
 * Narrowing helper for "object-like" values.
 *
 * Many type guards start from `unknown`. This helper provides a safe first step:
 * it checks that the value is a non-null object so properties can be read without
 * runtime errors and without type assertions.
 *
 * @param value
 *   Unknown value to test.
 * @returns
 *   `true` if `value` is a non-null object; otherwise `false`.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
