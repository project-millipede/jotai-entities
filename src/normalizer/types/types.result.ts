// ============================================================================
// NORMALIZED RESULT
// ============================================================================
//
// The `result` half of `normalize(...)`: the same data, with every entity
// replaced by its id.
//
//   normalize(posts, [postEntity]).result   // Post[]  ->  string[]
//
// It uses the router from `types.atomic.ts` (`RouteSchema`) with three results
// of its own, one per kind of schema:
//
//   entity schema   -> the id type of the entity     (EntityIdType)
//   list schema     -> a list of results             (ResultHandleArray)
//   object schema   -> the object, field by field    (ResultHandleObject)
//
// The examples in this file all use these types:
//
//   type User = { id: number; name: string };
//   type Post = { id: string; title: string; author: User; comments: Comment[] };
//
//   const userEntity = schema<User>().entity('users', {});
//   const postEntity = schema<Post>().entity('posts', {
//     author: userEntity,
//     comments: [commentEntity]
//   });
// ============================================================================

import { Simplify } from 'type-fest';
import {
  EntityOrListSchema,
  NormalizedEntities,
  RouteSchema
} from './types.atomic';
import { EntityId, IsWideSchema } from './types.common';
import type { EntitySchemaShape, InputOf } from './types.shape';

// ============================================================================
// LAYER 3: Result Handlers
// ============================================================================

/**
 * EntityIdType<E>
 * ---------------
 * 1. Entity Handler: the type of an entity's `id`. In the result, an entity is
 * replaced by its id, so this is what an entity schema contributes.
 *
 * Contract:
 * - Input: `E`, an entity schema (anything else gives `never`)
 * - Result: the type of the `id` field of the entity's data type
 *
 * Step-by-step:
 * 1) Data phase:
 *    `InputOf<E>`
 *    - The data type the schema describes, for example `Post`.
 *
 * 2) Id phase:
 *    `... extends { id: infer Id } ? Id : never`
 *    - Reads the type of its `id` field.
 *
 * Example outcomes:
 * - `EntityIdType<typeof postEntity>` -> `string`
 * - `EntityIdType<typeof userEntity>` -> `number`
 * - an entity schema whose data type has no `id` field -> `never`
 * - `EntityIdType<(typeof postEntity)[]>` -> `never` (not an entity schema)
 */
export type EntityIdType<E> = E extends EntitySchemaShape
  ? InputOf<E> extends { id: infer Id }
    ? Id
    : never
  : never;

/**
 * ResultHandleArray<I, S>
 * -----------------------
 * 2. Array Handler: the result for a list of data under a list schema.
 *
 * Contract:
 * - Input: `I`, the data type (a list), and `S`, a list schema
 * - Result: a list of the results of its elements
 *
 * Step-by-step:
 * 1) Item phase:
 *    `I extends readonly (infer Item)[]`
 *    - The data type of ONE element of the list.
 *
 * 2) Element schema phase:
 *    `S extends readonly (infer ElementSchema)[]`
 *    - The schema of ONE element of the list.
 *
 * 3) Result phase:
 *    `NormalizedResult<Item, ElementSchema>[]`
 *    - The result of one element, as a list.
 *
 * Example outcomes:
 * - `ResultHandleArray<Post[], (typeof postEntity)[]>` -> `string[]`
 * - `ResultHandleArray<[Post, Post], (typeof postEntity)[]>` -> `string[]`
 *   (a tuple becomes a plain list)
 * - `ResultHandleArray<Post, (typeof postEntity)[]>` -> `never`
 *   (the data is not a list)
 */
type ResultHandleArray<I, S> = I extends readonly (infer Item)[]
  ? S extends readonly (infer ElementSchema)[]
    ? NormalizedResult<Item, ElementSchema>[]
    : never
  : never;

/**
 * ResultOfField<I, S, K>
 * ----------------------
 * The result type of ONE field of an object.
 *
 * Contract:
 * - Input: `I`, an object data type, `S`, an object schema, and `K`, the name
 *   of one field of `I`
 * - Result: the type that field has in the result
 *
 * Step-by-step:
 * 1) Lookup phase:
 *    `K extends keyof S`
 *    - Does the schema name this field?
 *
 * 2) Named phase:
 *    `NormalizedResult<I[K], NonNullable<S[K]>>`
 *    - Yes: the field's data is normalized with the field's schema.
 *    - `NonNullable` removes the `undefined` an optional schema field adds.
 *
 * 3) Unnamed phase:
 *    `I[K]`
 *    - No: the schema does not care about this field. It stays as it is.
 *
 * Example outcomes, with
 * `I = { feed: Post[]; me: User; note: string }` and
 * `S = { feed: (typeof postEntity)[]; me: typeof userEntity }`:
 * - `ResultOfField<I, S, 'feed'>` -> `string[]`
 * - `ResultOfField<I, S, 'me'>` -> `number`
 * - `ResultOfField<I, S, 'note'>` -> `string` (not named by the schema)
 */
type ResultOfField<I, S, K extends keyof I> = K extends keyof S
  ? NormalizedResult<I[K], NonNullable<S[K]>>
  : I[K];

/**
 * ResultHandleObject<I, S>
 * ------------------------
 * 3. Object Handler: the result for an object of data under a plain object
 * schema.
 *
 * Contract:
 * - Input: `I`, the data type (an object), and `S`, a plain object schema
 *   (anything else gives `never`)
 * - Result: the same object, with every field the schema names normalized
 *
 * Step-by-step:
 * 1) Map phase:
 *    `{ [K in keyof I]: ... }`
 *    - One property per field of the DATA, not of the schema. That is why
 *      fields the schema does not name survive.
 *    - Optional fields stay optional.
 *
 * 2) Field phase:
 *    `ResultOfField<I, S, K>`
 *    - The result type of that one field.
 *
 * Example:
 * ```ts
 * type Feed = { feed: Post[]; me: User; note: string; maybe?: User };
 * type FeedSchema = {
 *   feed: (typeof postEntity)[];
 *   me: typeof userEntity;
 *   maybe: typeof userEntity;
 * };
 *
 * type Result = ResultHandleObject<Feed, FeedSchema>;
 * // Result:
 * //   {
 * //     feed: string[];     // was Post[]
 * //     me: number;         // was User
 * //     note: string;       // unchanged, the schema does not name it
 * //     maybe?: number;     // was User, still optional
 * //   }
 * ```
 *
 * Why an entity schema and a list are ruled out first:
 * - The router computes this handler for EVERY schema, also for an entity
 *   schema (see `RouteSchema`). An entity schema and a list are objects too,
 *   so they are excluded before the object check (see `EntityOrListSchema`).
 *
 * Example outcomes:
 * - `ResultHandleObject<Feed, {}>` -> `Feed`, unchanged (no field is named)
 */
type ResultHandleObject<I, S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? { [K in keyof I]: ResultOfField<I, S, K> }
    : never;

// ============================================================================
// LAYER 4: Matcher for Results
// ============================================================================

/**
 * ProcessNormalizedResult<I, S>
 * -----------------------------
 * The result for data `I` under ONE schema `S`, whatever its kind.
 *
 * Contract:
 * - Input: `I`, the data type, and `S`, a single schema
 * - Result: the type of the normalized data
 *
 * Generic Composition:
 * 1) `EntityIdType<S>`, `ResultHandleArray<I, S>`, `ResultHandleObject<I, S>`:
 *    one result per kind of schema.
 * 2) `RouteSchema`: returns the one that belongs to the kind of `S`. It uses
 *    the same detectors as the bucket walk (`IsEntity`, `IsArray`, `IsObject`).
 *
 * Note:
 * - The entity result does not look at `I`. Whatever the data type is, an
 *   entity schema gives the entity's id type:
 *   `ProcessNormalizedResult<Post[], typeof postEntity>` is `string`. A data
 *   type that does not fit the schema is not detected here.
 */
type ProcessNormalizedResult<I, S> = RouteSchema<
  S,
  EntityIdType<S>,
  ResultHandleArray<I, S>,
  ResultHandleObject<I, S>
>;

// ============================================================================
// The Singular Entity Shape
// ============================================================================

/**
 * NormalizedEntity<Input, Definition>
 * -------------------------------------
 * Represents the final shape of a SINGLE entity after normalization, as it is
 * stored in its bucket.
 *
 * Step-by-step:
 * 1) Result phase:
 *    `NormalizedResult<Input, Definition>`
 *    - The entity's data type, with every relation the definition names
 *      replaced by the id of the related entity.
 *
 * 2) Id phase:
 *    `& { id: EntityId }`
 *    - Guarantees the entity has an id.
 *
 * 3) Display phase:
 *    `Simplify<...>` (type-fest)
 *    - Flattens the intersection, so an editor shows one plain object.
 *
 * Example outcomes:
 * - `NormalizedEntity<Post, (typeof postEntity)['definition']>` ->
 *   `{ id: string; title: string; author: number; comments: string[] }`
 * - for a data type without an `id` field, `{ name: string }` ->
 *   `{ name: string; id: EntityId }`
 */
export type NormalizedEntity<Input extends object, Definition> = Simplify<
  NormalizedResult<Input, Definition> & { id: EntityId }
>;

/**
 * EntityType<E>
 * -------------
 * The user-facing normalized entity type derived from an entity schema.
 *
 * Reads the `Input` and `Definition` parts from the three-property shape,
 * without relying on `any`, `AnyEntitySchema` or the `EntitySchema` class.
 *
 * Example outcomes:
 * - `EntityType<typeof postEntity>` ->
 *   `{ id: string; title: string; author: number; comments: string[] }`
 * - `EntityType<(typeof postEntity)[]>` -> `never` (not an entity schema)
 */
export type EntityType<E> = E extends EntitySchemaShape
  ? NormalizedEntity<InputOf<E>, E['definition']>
  : never;

// ============================================================================
// LAYER 5: Public API
// ============================================================================

/**
 * NormalizedResult<I, S>
 * ----------------------
 * The entry point: the type of data `I` after it was normalized with schema
 * `S`.
 *
 * Contract:
 * - Input: `I`, the data type, and `S`, a schema
 * - Result: `I` with every entity replaced by its id
 *
 * Step-by-step:
 * 1) Object phase:
 *    `I extends object ? ... : I`
 *    - Only objects (and lists) can hold entities. A string, a number or
 *      `undefined` is returned as it is.
 *    - A union is checked member by member, so an optional field
 *      (`User | undefined`) becomes `number | undefined`.
 *
 * 2) Some-schema phase:
 *    `IsWideSchema<S> extends true ? EntityId | object | undefined : ...`
 *    - For a schema that is only known as `SchemaNode`, the result is one of
 *      the three things normalizing an object can produce: an id (or none,
 *      for an entity without one), a list, or an object.
 *    - A plain conditional, so the match below is not started for it.
 *
 * 3) Union distribution:
 *    `S extends unknown ? ... : never`
 *    - Evaluates each schema variant independently (see `KeysOfUnion` in
 *      `utils/type-utils` for the pattern).
 *
 * 4) Match phase:
 *    `ProcessNormalizedResult<I, S>`
 *    - The result for this data under this one schema.
 *
 * Example outcomes:
 * - `NormalizedResult<Post, typeof postEntity>` -> `string`
 * - `NormalizedResult<Post[], (typeof postEntity)[]>` -> `string[]`
 * - `NormalizedResult<{ feed: Post[]; me: User }, { feed: [...]; me: ... }>`
 *   -> `{ feed: string[]; me: number }`
 * - `NormalizedResult<string, typeof postEntity>` -> `string`
 * - `NormalizedResult<Post, typeof postEntity | typeof userEntity>` ->
 *   `string | number` (one id type per schema variant)
 * - `NormalizedResult<Post[], SchemaNode>` -> `EntityId | object | undefined`
 */
export type NormalizedResult<I, S> = I extends object
  ? IsWideSchema<S> extends true
    ? EntityId | object | undefined
    : S extends unknown // Union distribution
      ? ProcessNormalizedResult<I, S>
      : never
  : I;

/**
 * NormalizedData<I, S>
 * --------------------
 * Represents the complete normalized output.
 *
 * It consists of:
 *   - `result`: The normalized version of the input `I` based on the schema `S`.
 *               (e.g., An array of string IDs, or a single string ID).
 *   - `entities`: The consolidated database of all extracted entities.
 *
 * Example outcomes:
 * - `NormalizedData<Post[], (typeof postEntity)[]>` ->
 *   `{ result: string[]; entities: { posts: ...; users: ...; comments: ... } }`
 */
export type NormalizedData<I, S> = {
  result: NormalizedResult<I, S>;
  entities: NormalizedEntities<S>;
};
