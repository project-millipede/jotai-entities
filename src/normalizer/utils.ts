import { EntitySchema } from './entity-v2';
import type {
  EntityId,
  EntitySchemaNode,
  ArraySchemaNode,
  SchemaNode
} from './types';
import { describeValueKind, stringKeysOf } from '../utils/type-utils';

/**
 * The entries of an entity schema definition: field name and the schema node
 * declared for that field.
 */
export type DefinitionEntries = Array<[field: string, schema: SchemaNode]>;

/**
 * Lists the relations of an entity schema: one entry per field its
 * definition names.
 *
 * 1. The definition is read at the moment of the call, so relations added
 *    with `define` are included from the next walk on.
 * 2. A field whose schema is `undefined` is left out.
 * 3. An entity without relations gives an empty list.
 *
 * @param schema The entity schema.
 * @returns Field name and schema node, in the order of the definition.
 *
 * @example
 * definitionEntries(commentSchema);
 * // [['author', userSchema], ['comments', [commentSchema]]]
 */
export const definitionEntries = (
  schema: EntitySchemaNode
): DefinitionEntries => {
  const { definition } = schema;
  const entries: DefinitionEntries = [];

  for (const field of stringKeysOf(definition)) {
    const fieldSchema = definition[field];
    if (nonNullable(fieldSchema)) {
      entries.push([field, fieldSchema]);
    }
  }

  return entries;
};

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
