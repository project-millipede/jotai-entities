import { EntitySchema } from './entity-v2';
import type {
  EntityId,
  EntitySchemaNode,
  ArraySchemaNode,
  SchemaNode
} from './types';
import { isRecord } from '../utils/guards';
import { describeValueKind } from '../utils/type-utils';

/**
 * Determines whether a given value qualifies as an EntityId.
 *
 * An EntityId is a string (see `EntityId`). This function serves as a type
 * guard, allowing TypeScript to narrow the type of the value when this
 * function returns `true`.
 *
 * @param v - The value to test.
 * @returns `true` if the value is a string, otherwise `false`.
 */
export const isEntityId = (v: unknown): v is EntityId => {
  return typeof v === 'string';
};

/**
 * Checks that a value can be the id of an entity, and throws when it cannot.
 *
 * 1. An id is a string. Any other value throws a `TypeError` that names the
 *    entity and the kind of value it got.
 * 2. An id is not empty. The empty string throws a `TypeError`.
 * 3. This is the one place that decides what an id is. `normalize` calls it
 *    for every entity, and the graph adapter for every id it is handed.
 *
 * @param entityKey - The key of the entity schema, which is also the name of
 *   its bucket, such as `users`. It is used in the message only.
 * @param id - The value to check.
 * @returns Nothing. After the call TypeScript treats `id` as an `EntityId`.
 * @throws {TypeError} When `id` is not a string, or is the empty string.
 *
 * @example
 * assertEntityId('users', 'u1');
 * // passes
 * assertEntityId('users', 7);
 * // TypeError: Entity "users": the id must be a string, got number.
 * assertEntityId('users', '');
 * // TypeError: Entity "users": the id must not be an empty string.
 */
export function assertEntityId(
  entityKey: string,
  id: unknown
): asserts id is EntityId {
  if (!isEntityId(id)) {
    throw new TypeError(
      `Entity "${entityKey}": the id must be a string, got ${describeValueKind(id)}.`
    );
  }

  if (id === '') {
    throw new TypeError(
      `Entity "${entityKey}": the id must not be an empty string.`
    );
  }
}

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
export const isArraySchema = (schema: SchemaNode): schema is ArraySchemaNode => {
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

/**
 * Reads the id of an entity from its `id` property.
 *
 * 1. An entity has an id. Where a schema says an entity belongs, an object
 *    is that entity, so an object without an `id` is refused.
 * 2. It is refused like an `id` that is not a string, or the empty string:
 *    with a `TypeError` that names the bucket (`assertEntityId`).
 *
 * @param entityKey - The bucket of the entity, for the message.
 * @param input - The entity as it was handed in.
 * @returns The id.
 * @throws {TypeError} When there is no id, or it is not a non-empty string.
 *
 * @example
 * readEntityId('users', { id: 'u1', name: 'Ada' }); // 'u1'
 * readEntityId('users', { name: 'Ada' });
 * // TypeError: Entity "users": the id must be a string, got undefined.
 * readEntityId('users', { id: 7 });
 * // TypeError: Entity "users": the id must be a string, got number.
 */
export const readEntityId = (entityKey: string, input: unknown): EntityId => {
  const id = isRecord(input) ? input['id'] : undefined;

  assertEntityId(entityKey, id);

  return id;
};
