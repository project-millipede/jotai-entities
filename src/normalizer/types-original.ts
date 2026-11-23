import type { UnionToIntersection, ConditionalKeys } from 'type-fest';

import { EntitySchema } from './entity-v2';

export type Dictionary<T> = {
  [id: string]: T | undefined;
};

export type EntityId = string | number;

/** A mapping from an entity’s fields to sub‑schemas. */
export type EntitySchemaDefinition<T> = {
  [P in keyof T]?: Schema<T[P] & object>;
};

/**
 * Example: Self-referencing schema with CircularMark
 *
 * Suppose we have an entity schema for "Comment" that references itself, like a
 * typical nested comment thread. During definition, we do:
 *
 *   const commentSchema = schema<Comment>()
 *     .entity('comments')
 *     // The callback receives `self` as `this & CircularMark`
 *     .define(self => ({
 *       comments: [self],
 *     }));
 *
 * In the type system, that callback effectively marks the schema as `CircularMark`
 * for any path that sees 'self'. So when we later compute `NormalizedEntitiesUnion`
 * for this schema, we see:
 *
 *   type NormalizedEntitiesUnion<typeof commentSchema>
 *
 * Because `commentSchema` references itself, one branch of the type expansion
 * includes `this & CircularMark`. Without a check for `S extends CircularMark`,
 * the type system would try to keep expanding the same entity schema forever.
 *
 * However, with the snippet:
 *
 *   S extends CircularMark
 *     ? never
 *     : NormalizedEntitiesUnionImpl<Input, Key, Definition>
 *
 * as soon as the type checker encounters the schema *and* sees it's intersected
 * with `CircularMark`, it returns `never`. That tells TypeScript:
 * "Stop recursing here—it's a circular reference."
 *
 * Practically, this means the infinite loop of:
 *   commentSchema -> comments: [commentSchema] -> comments: [commentSchema] -> ...
 * is truncated at the point where `commentSchema` is recognized as `CircularMark`.
 *
 * So the union-building logic does not explode into an infinite type. Instead,
 * we get a finite, well-defined union of entity dictionaries.
 *
 * Summary:
 * - `CircularMark` is injected during the self-referencing `.define(self => ...)`.
 * - `NormalizedEntitiesUnion` checks for `S extends CircularMark` and returns `never`.
 * - Infinite recursion is avoided at the type level.
 */
export type CircularMark = { __mark: 'circular' };

/**
 * MapToSchema<T>
 * -------------
 * Recursively maps each property of T to a schema.
 *
 * For each property P in T:
 *   - If T[P] is an object (i.e. it extends object), then compute its schema
 *     using Schema<T[P]>.
 *   - Otherwise (if T[P] is not an object), assign the type `never`.
 *
 * This results in a new type whose keys are the same as T, but whose values are
 * the corresponding schema types.
 */
export type MapToSchema<T extends object> = {
  [P in keyof T]: T[P] extends object ? Schema<T[P]> : never;
};

/**
 * SchemaObject<T>
 * ---------------
 * Represents a schema for an object T that contains nested object properties.
 *
 * First, it uses ConditionalKeys<T, object> to check if there are any keys in T
 * whose values are objects.
 *   - If there are no such keys (i.e. ConditionalKeys<T, object> resolves to
 *     never), then SchemaObject<T> is never.
 *   - Otherwise, it uses MapToSchema<T> to transform every property into its
 *     corresponding schema.
 */
export type SchemaObject<T extends object> =
  ConditionalKeys<T, object> extends never ? never : MapToSchema<T>;

/**
 * SchemaArray<T>
 * --------------
 * Defines the schema for an array where each element is expected to be an
 * object.
 *
 * Details:
 * - `T` is the type of each element in the array. For example, for an array of
 *   `User` objects, `T` would be `User`.
 * - The intersection `T & object` ensures that each element is treated as an
 *   object, which is necessary because the `Schema` type is designed to work
 *   with object types.
 * - `Schema<T & object>` computes the schema for a single element.
 * - Wrapping the result in `Array<...>` indicates that the overall schema is an
 *   array where every element conforms to the computed schema.
 *
 * Summary: `SchemaArray<T>` takes an array of elements of type `T`, enforces
 * that each element is an object, derives the corresponding schema for each,
 * and represents the result as an array of those schemas.
 */
export type SchemaArray<T> = Array<Schema<T & object>>;

/**
 * Schema<T>
 * ---------
 * The top‑level schema type that determines the appropriate schema type based
 * on the shape of T.
 *
 * It uses a conditional type to check whether T is an array:
 *
 *   [T] extends [(infer I)[]]
 *
 * Explanation of this condition:
 *   - The tuple [T] is used to avoid unwanted distribution when T is a union.
 *   - It checks if T is assignable to an array type. If so, it uses the `infer`
 *     keyword to extract the element type I.
 *
 * If T is an array:
 *   - The type resolves to SchemaArray<I>, meaning that the schema is an array
 *     of schemas for the element type.
 *
 * If T is not an array:
 *   - The type falls back to a union:
 *     - EntitySchema<T, any, any>: which is used when T is treated as a
 *       normalized entity,
 *     - SchemaObject<T>: which is used when T is a plain object with nested
 *       object properties.
 */
export type Schema<T extends object> = [T] extends [(infer I)[]]
  ? SchemaArray<I>
  : EntitySchema<T, any, any> | SchemaObject<T>;

/**
 * AnyEntitySchema
 * ---------------
 * A simplified alias for an entity schema that uses only three type parameters.
 *
 * Details:
 * - The first parameter represents the input object (here, it accepts any
 *   object).
 * - The second parameter is the key type (using string).
 * - The third parameter stands for the schema definition (here, any).
 *
 * This alias lets us refer to an entity schema without repeatedly specifying
 * all three type parameters.
 */
export type AnyEntitySchema = EntitySchema<any, string, any>;

/**
 * AnySchemaArray
 * --------------
 * Defines the schema for an array of schemas.
 *
 * Explanation:
 * - Each element in the array is an `AnySchema`, meaning it can be either an
 *   entity schema, another array schema, or an object schema.
 * - This type is represented as an array of `AnySchema` using the standard
 *   Array syntax.
 */
export type AnySchemaArray = Array<AnySchema>;

/**
 * AnySchemaObject
 * ---------------
 * Represents a schema for a plain object whose properties may be schemas.
 *
 * Details:
 * - Each key in the object is a string.
 * - The corresponding value is either an `AnySchema` or undefined, allowing
 *   optional schema definitions.
 */
export type AnySchemaObject = { [key: string]: AnySchema | undefined };

/**
 * AnySchema
 * ---------
 * A union type that represents any valid schema in our system.
 *
 * It can be one of:
 *   - An entity schema (`AnyEntitySchema`)
 *   - An array schema (`AnySchemaArray`)
 *   - An object schema (`AnySchemaObject`)
 *
 * This union allows flexibility when working with various schema shapes.
 */
export type AnySchema = AnyEntitySchema | AnySchemaArray | AnySchemaObject;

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
 * EntityIdType<E>
 * ---------------
 * Extracts the type of the entity's ID from the given entity schema.
 *
 * Details:
 * - The generic parameter `E` must extend `AnyEntitySchema`, ensuring it's an
 *   entity schema.
 * - The type uses a conditional check to determine if `E` is an instance of
 *   `EntitySchema` by inferring its input type (`Input`).
 * - It then checks if the `Input` type contains an `id` property:
 *    - If `Input` has an `id` property, it infers its type as `U` and returns
 *      that type.
 *    - Otherwise, it resolves to `never`.
 *
 * Summary: `EntityIdType<E>` extracts and returns the type of the "id" property
 * from the entity schema's input type. If the input type does not have an "id"
 * property, the type resolves to `never`.
 */
export type EntityIdType<E extends AnyEntitySchema> =
  E extends EntitySchema<infer Input, any, any>
    ? Input extends { id: infer U }
      ? U
      : never
    : never;

/**
 * NormalizedEntity<Input, Definition>
 * -------------------------------------
 * Represents a normalized entity derived from an input type and a schema
 * definition. The normalized entity includes all processed fields plus an "id"
 * property.
 */
export type NormalizedEntity<
  Input extends object,
  Definition extends EntitySchemaDefinition<Input>
> = NormalizedResult<Input, Definition> & { id: EntityId };

/**
 * EntityType<E>
 * -------------
 * The user-facing normalized entity type derived from an entity schema.
 *
 * For an entity schema E, this extracts the input and definition types and
 * returns the corresponding NormalizedEntity.
 */
export type EntityType<E extends AnyEntitySchema> =
  E extends EntitySchema<infer Input, any, infer Definition>
    ? NormalizedEntity<Input, Definition>
    : never;

/**
 * NormalizedArrayResult<I, S>
 * ---------------------------
 * Represents the normalized result for an array of items.
 *
 * Each element in the input array I is normalized using the schema S[0],
 * and the result is returned as an array.
 */
type NormalizedArrayResult<
  I,
  S extends AnySchemaArray
> = I extends (infer Item)[] ? NormalizedResult<Item, S[0]>[] : never;

/**
 * NormalizedObjectResult<I, S>
 * ----------------------------
 * Represents the normalized result for an object.
 *
 * For each property in the input object I, if a corresponding schema exists in
 * S, its value is normalized using that schema; otherwise, the original value
 * is kept.
 */
type NormalizedObjectResult<I, S extends AnySchemaObject> = {
  [K in keyof I]: K extends keyof S
    ? NormalizedResult<I[K], Extract<S[K], AnySchema>>
    : I[K];
};

/**
 * NormalizedResult<I, S>
 * ----------------------
 * Derives the normalized result of an input I based on the provided schema S.
 *
 * - If I is an object and S is an entity schema, the result is the entity's ID.
 * - If S is an array schema, each element is normalized accordingly.
 * - If S is an object schema, each property is normalized based on its
 *   corresponding schema.
 * - Otherwise, the input is returned as is.
 */
export type NormalizedResult<I, S extends AnySchema> = I extends object
  ? S extends AnyEntitySchema
    ? EntityIdType<S>
    : S extends AnySchemaArray
      ? NormalizedArrayResult<I, S>
      : S extends AnySchemaObject
        ? NormalizedObjectResult<I, S>
        : never
  : I;

/**
 * NormalizedEntitiesUnionImpl<Input, Key, Definition>
 * ----------------------------------------------------
 * Helper type that represents a union of entity dictionaries.
 *
 * It includes:
 *   - A dictionary keyed by Key mapping to normalized entities
 *     (NormalizedEntity<Input, Definition>).
 *   - And recursively includes entities from the provided schema definition.
 */
type NormalizedEntitiesUnionImpl<
  Input extends object,
  Key extends string,
  Definition extends EntitySchemaDefinition<Input>
> =
  | Record<Key, Dictionary<NormalizedEntity<Input, Definition>>>
  | NormalizedEntitiesUnion<Definition>;

/**
 * NormalizedEntitiesUnion<S>
 * --------------------------
 * Recursively explores a schema `S` to produce a **union** of all possible
 * entity "buckets" that might appear when normalizing data. Each part of the
 * schema can:
 *
 *   - Be an entity schema (`AnyEntitySchema`), which yields a dictionary for
 *     that specific entity key (like `authors` or `books`), plus recursively
 *     derived dictionaries from any sub‑schemas.
 *   - Be an array schema, in which case we look at the sub‑schema `[0]`.
 *   - Be an object schema, in which case we gather entities from each key.
 *
 * Ultimately, the result is **not** a single combined type but a union of many
 * dictionary types. For instance, we might get something like:
 *
 *   { authors: Dictionary<...> }
 *   |
 *   { books: Dictionary<...> }
 *   |
 *   { publishers: Dictionary<...> }
 *
 * Later, we apply `UnionToIntersection` to merge all those possibilities into
 * one final mapped type that contains every entity bucket side by side.
 */
export type NormalizedEntitiesUnion<S extends AnySchema> =
  /**
   * If S is the catch-all "AnySchema" type—which means S is too generic and
   * doesn't correspond to a specific schema structure—then we return `never` to
   * prevent further (and uninformative) type expansion.
   */
  AnySchema extends S
    ? never
    : // Otherwise, if S is an entity schema, check if it's marked as circular:
      S extends EntitySchema<infer Input, infer Key, infer Definition>
      ? S extends CircularMark
        ? // If it's marked circular, stop recursion:
          never
        : // Otherwise, gather its entity buckets:
          NormalizedEntitiesUnionImpl<Input, Key, Definition>
      : // If S is an array schema, normalize the first element's shape:
        S extends AnySchemaArray
        ? NormalizedEntitiesUnion<S[0]>
        : // If S is an object schema, gather from each key and union them:
          S extends Record<string, AnySchema>
          ? {
              [P in keyof S]: NormalizedEntitiesUnion<S[P]>;
            }[keyof S]
          : // If none match, yield `never`:
            never;

/**
 * NormalizedEntities<S>
 * ---------------------
 * Produces a **single** consolidated entity dictionary from a **union** of
 * possible dictionaries. It does this by taking the union computed in
 * `NormalizedEntitiesUnion<S>` and applying `UnionToIntersection<...>`.
 *
 * In simpler terms: during normalization, each part of the schema can contribute
 * its own "bucket" of entities. By the end, we want a combined structure, e.g.:
 *
 *   {
 *     authors: {
 *       'a1': { id: 'a1', name: 'Jane', ... },
 *       'a2': { id: 'a2', name: 'Bob', ... }
 *     },
 *     books: {
 *       'b1': { id: 'b1', title: 'My Great Novel', author: 'a1', ... },
 *       ...
 *     }
 *   }
 *
 * Because `NormalizedEntitiesUnion` gives us a union of all possible dictionary
 * types, we apply `UnionToIntersection` so that all buckets co-exist in a single
 * mapped object.
 */
export type NormalizedEntities<S extends AnySchema> = UnionToIntersection<
  NormalizedEntitiesUnion<S>
>;

/**
 * NormalizedData<I, S>
 * --------------------
 * Represents the complete normalized output.
 *
 * It consists of:
 *   - `result`: The normalized version of the input I based on the schema S.
 *   - `entities`: The collection of all normalized entities extracted from S.
 */
export type NormalizedData<I, S extends AnySchema> = {
  result: NormalizedResult<I, S>;
  entities: NormalizedEntities<S>;
};
