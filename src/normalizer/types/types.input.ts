// ============================================================================
// INPUT TYPE
// ============================================================================
//
// From a schema back to the data type it describes. This is the opposite
// direction of `types.result.ts`:
//
//   types.result.ts   data type + schema  ->  the data with ids   (normalize)
//   types.input.ts    schema              ->  the data type        (denormalize)
//
//   ExtractInputType<[typeof postEntity]>   // -> Post[]
//
// `denormalize(...)` uses it for its return type: given ids, a schema and the
// buckets, it gives back the nested data the schema describes.
//
// It uses the router from `types.atomic.ts` (`RouteSchema`) with three results
// of its own, one per kind of schema:
//
//   entity schema   -> the entity's data type        (ExtractHandleEntity)
//   list schema     -> a list of the element's type  (ExtractHandleArray)
//   object schema   -> an object, field by field     (ExtractHandleObject)
//
// The examples in this file all use these types:
//
//   type User = { id: string; name: string };
//   type Post = { id: string; title: string; author: User; comments: Comment[] };
//
//   const userEntity = schema<User>().entity('users', {});
//   const postEntity = schema<Post>().entity('posts', {
//     author: userEntity,
//     comments: [commentEntity]
//   });
// ============================================================================

import type { EntityOrListSchema, RouteSchema } from './types.atomic';
import type { EntitySchemaNode, IsWideSchema } from './types.common';
import type { EntitySchemaShape, InputOf } from './types.shape';

// ============================================================================
// LAYER 3: Input Extraction Handlers
// ============================================================================

/**
 * ExtractHandleEntity<S>
 * ----------------------
 * 1. Entity Handler: the data type an entity schema describes.
 *
 * Contract:
 * - Input: `S`, an entity schema (anything else gives `never`)
 * - Result: the entity's data type
 *
 * 1) Base case (stop recursion):
 *    An entity carries its declared model, so extraction stops here even
 *    when its definition contains relation schemas.
 *
 * 2) Result phase (read the model):
 *    `InputOf<S>` reads the schema's compile-time anchor.
 *    For `schema<Post>().entity('posts')` the result is `Post`, including
 *    its nested fields.
 *
 * Example outcomes:
 * - `ExtractHandleEntity<typeof postEntity>` -> `Post`
 * - `ExtractHandleEntity<(typeof postEntity)[]>` -> `never` (not an entity
 *   schema)
 */
type ExtractHandleEntity<S> = S extends EntitySchemaShape ? InputOf<S> : never;

/**
 * ExtractHandleArray<S>
 * ---------------------
 * 2. Array Handler: the data type a list schema describes.
 *
 * Contract:
 * - Input: `S`, a list schema (anything else gives `never`)
 * - Result: a list of the element schema's data type
 *
 * Step-by-step:
 * 1) Element phase:
 *    `S extends readonly (infer ElementSchema)[]` identifies the element schema.
 *
 * 2) Recursive call (element):
 *    `ExtractInputType<ElementSchema>` computes the element type.
 *    For `[typeof userEntity]`, that call gives `User`.
 *
 * 3) Result phase (build the list):
 *    The trailing `[]` in `ExtractInputType<ElementSchema>[]` wraps the
 *    element type. The result is `User[]`.
 *
 * Example outcomes:
 * - `ExtractHandleArray<(typeof postEntity)[]>` -> `Post[]`
 * - `ExtractHandleArray<readonly [typeof postEntity]>` -> `Post[]`
 *   (a tuple becomes a plain list)
 * - `ExtractHandleArray<[]>` -> `never[]` (a list schema without an element
 *   schema describes no element type)
 */
type ExtractHandleArray<S> = S extends readonly (infer ElementSchema)[]
  ? ExtractInputType<ElementSchema>[]
  : never;

/**
 * ExtractHandleObject<S>
 * ----------------------
 * 3. Object Handler: the data type a plain object schema describes.
 *
 * Contract:
 * - Input: `S`, a plain object schema (anything else gives `never`)
 * - Result: an object with the same field names, each typed with the data
 *   type of that field's schema
 *
 * Step-by-step:
 * 1) Map phase:
 *    `[K in keyof S]` selects each field key. Optional fields stay optional.
 *
 * 2) Field phase (recursive call):
 *    `ExtractInputType<S[K]>` computes the type for one field.
 *    For `{ authors: [typeof userEntity] }`, the call for `authors` gives `User[]`.
 *
 * 3) Result phase (collect fields):
 *    `{ [K in keyof S]: ExtractInputType<S[K]> }` places each result at its
 *    original key. The result in this example is `{ authors: User[] }`.
 *
 * Example:
 * ```ts
 * type FeedSchema = {
 *   feed: (typeof postEntity)[];
 *   me: typeof userEntity;
 *   maybe?: typeof userEntity;
 * };
 *
 * type Result = ExtractHandleObject<FeedSchema>;
 * // Result:
 * //   {
 * //     feed: Post[];
 * //     me: User;
 * //     maybe?: User;   // still optional
 * //   }
 * ```
 *
 * Why an entity schema and a list are ruled out first:
 * - The router computes this handler for EVERY schema, also for an entity
 *   schema (see `RouteSchema`). An entity schema and a list are objects too,
 *   so they are excluded before the object check (see `EntityOrListSchema`).
 *
 * Note:
 * - Only the fields the schema names appear. A field of the data that the
 *   schema does not mention is not part of the result, because a schema says
 *   nothing about it.
 *
 * Example outcomes:
 * - `ExtractHandleObject<{ page: { feed: (typeof postEntity)[] } }>` ->
 *   `{ page: { feed: Post[] } }` (nested object schemas are followed)
 * - `ExtractHandleObject<{}>` -> `{}`
 */
type ExtractHandleObject<S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? { [K in keyof S]: ExtractInputType<S[K]> }
    : never;

// ============================================================================
// LAYER 4: Input Extraction Matcher
// ============================================================================

/**
 * InputForEachSchemaMember<S>
 * ---------------------------
 * Computes the data type described by `S`. For a union, the result is the
 * union of the data types described by its members.
 *
 * 2) Union distribution:
 *    `S extends unknown ? ... : never`
 *    - S appears directly to the left of `extends`, so TypeScript evaluates
 *      the true branch once per union member. `KeysOfUnion` in
 *      `utils/type-utils` uses the same pattern.
 *
 * 3) Match phase:
 *    For this union member, `RouteSchema` selects the result for its kind.
 *    - `IsEntity<S>` → `ExtractHandleEntity<S>`
 *    - `IsArray<S>`  → `ExtractHandleArray<S>`
 *    - `IsObject<S>` → `ExtractHandleObject<S>`
 *    If none matches, the result is `never`.
 *
 * 4) Result phase (collect member types):
 *    The distributive conditional combines the selected results into a union.
 *    A member that gives `never` adds no type to that union.
 *
 * @example
 * type OneOrMany = InputForEachSchemaMember<typeof postEntity | [typeof postEntity]>;
 * // The entity handler gives Post. The array handler gives Post[].
 * // The result is Post | Post[].
 */
type InputForEachSchemaMember<S> =
  S extends unknown // Union distribution
    ? RouteSchema<
        S,
        ExtractHandleEntity<S>,
        ExtractHandleArray<S>,
        ExtractHandleObject<S>
      >
    : never;

// ============================================================================
// LAYER 5: Public API for Extraction
// ============================================================================

/**
 * ExtractInputType<S>
 * -------------------
 * Extracts the data type described by a schema. A position matching no
 * schema kind gives `never`. For an object field, that result stays at
 * the field's key.
 *
 * Step-by-step:
 * 1) Some-schema phase:
 *    `extends true` checks the answer from `IsWideSchema<S>`.
 *    - For `SchemaNode`, the answer is `true`. Only “some schema” is known,
 *      so the result is `object` and extraction stops here.
 *    - For `typeof userEntity`, the answer is `false`. Extraction continues
 *      with that schema and gives `User`.
 *
 * In steps 2 through 4, {@link InputForEachSchemaMember} matches each
 * union member to its schema kind and combines the results into a union.
 *
 * Example outcomes:
 * - `ExtractInputType<typeof postEntity>` -> `Post`
 * - `ExtractInputType<(typeof postEntity)[]>` -> `Post[]`
 * - `ExtractInputType<{ feed: (typeof postEntity)[]; me: typeof userEntity }>`
 *   -> `{ feed: Post[]; me: User }`
 * - `ExtractInputType<typeof postEntity | typeof userEntity>` ->
 *   `Post | User` (one data type per schema variant)
 * - `ExtractInputType<string>` -> `never`
 * - `ExtractInputType<{ label: string }>` -> `{ label: never }`
 * - `ExtractInputType<SchemaNode>` -> `object`
 * - `ExtractInputType<SchemaNode[]>` -> `object[]` (the element is wide)
 *
 * @typeParam S - The schema type to extract data from. It can be an entity
 * schema, a list schema, an object schema, or a union of those types.
 */
export type ExtractInputType<S> =
  IsWideSchema<S> extends true ? object : InputForEachSchemaMember<S>;

/**
 * Describes what `denormalize` returns for a literal root schema.
 *
 * The root is the schema passed directly to `denormalize`. Read the two
 * lines of this type as `A | B`. A value of either type is a possible
 * result. The leading `|` before `ExtractInputType<S>` is optional and
 * has no effect on the type.
 *
 * 1. Read the left side
 *
 *    `ExtractInputType<S>` supplies the data type described by the schema.
 *    For a user schema, it supplies `User` with its declared fields.
 *
 * 2. Read the right side
 *
 *    `S extends EntitySchemaNode ? undefined : never` checks the root
 *    schema type. For one entity it adds `undefined` because the requested
 *    ID might be absent. For a list or object it contributes `never`.
 *    No value has type `never`, so it adds no possible result.
 *
 * 3. Combine the results for each root
 *
 *    - For `user`, the type is `User | undefined`. At runtime an existing
 *      ID gives the user and a missing ID gives `undefined`.
 *    - For `[user]`, `User[] | never` simplifies to `User[]`.
 *    - For `{ me: user }`, `{ me: User } | never` simplifies to `{ me: User }`.
 *    - If the root can be `user` or `[user]`, the conditional checks each
 *      member separately. The left side gives `User | User[]` and the right
 *      side gives `undefined | never`. Together they give `User | User[] | undefined`.
 *
 * 4. Check where a value is missing
 *
 *    The conditional only accounts for the root. An existing user can
 *    still have an optional `name`. A missing ID inside a list or object
 *    can also produce `undefined` at that position at runtime, even though
 *    the root type keeps the declared element or field type. For example,
 *    a list containing one missing user ID gives `[undefined]` at runtime
 *    even though its declared type is `User[]`.
 *
 * @example
 * // Read the inferred type for each root schema.
 * import { schema, type DenormalizedResult } from 'jotai-entities';
 *
 * type User = { id: string; name: string };
 * const user = schema<User>().entity('users');
 *
 * type One = DenormalizedResult<typeof user>;         // User | undefined
 * type List = DenormalizedResult<[typeof user]>;      // User[] | never simplifies to User[]
 * type Page = DenormalizedResult<{ me: typeof user }>; // { me: User }
 * type OneOrMany = DenormalizedResult<typeof user | [typeof user]>;
 * // User | User[] | undefined
 *
 * @example
 * // Distinguish a missing user from an existing user with no name.
 * import { denormalize, schema } from 'jotai-entities';
 *
 * type UserWithOptionalName = { id: string; name?: string };
 * const userSchema = schema<UserWithOptionalName>().entity('users');
 * const rows = { users: { u1: { id: 'u1' } } };
 *
 * const missing = denormalize('u2', userSchema, rows); // undefined
 * const found = denormalize('u1', userSchema, rows);   // { id: 'u1' }
 * if (found !== undefined) {
 *   found.name; // Type is string | undefined. This user has no name.
 * }
 *
 * @typeParam S - The root schema passed to the literal-schema overload of
 *   `denormalize`. It can be an entity, list, or object schema, or a union
 *   of those schema types.
 *
 * @see {@link ExtractInputType}
 */
export type DenormalizedResult<S> =
  | ExtractInputType<S>
  | (S extends EntitySchemaNode ? undefined : never);
