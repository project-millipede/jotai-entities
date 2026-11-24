import type { Simplify, ValueOf } from 'type-fest';
import type { Denormalizer } from '../denormalize';
import type { Normalizer } from '../normalize';
import type { MergeBuckets } from './types.buckets';

// ============================================================================
// BASE TYPES & UTILS
// ============================================================================

export type Dictionary<T> = { [id: string]: T | undefined };
export type EntityId = string | number;
export type CircularMark = { __mark: 'circular' };
export type Entities = Record<string, Dictionary<object>>;

/**
 * The fields of one entity.
 *
 * Field values are intentionally `unknown`: they are the application's data,
 * and the normalizer moves them around without ever looking inside. Only the
 * fields a schema names as relations are interpreted, and those are narrowed
 * with guards at the point of use.
 */
export type EntityFields = Record<string, unknown>;

// ============================================================================
// SCHEMA NODES (what a schema IS at runtime)
// ============================================================================

/**
 * A schema is a tree with exactly three kinds of node. The traversal code
 * (`Normalizer`, `Denormalizer`) receives a `SchemaNode` and narrows it with
 * `isEntitySchema` / `isArraySchema`; whatever remains is an object schema.
 *
 *   EntitySchemaNode   schema<Post>().entity('posts', { ... })
 *   SchemaArrayNode    [postEntity]
 *   SchemaObjectNode   { voter: userEntity }
 */
export type SchemaNode = EntitySchemaNode | SchemaArrayNode | SchemaObjectNode;

/** A list schema. Only the first element is consulted. */
export type SchemaArrayNode = readonly SchemaNode[];

/** A plain object schema: field name to the schema of that field. */
export interface SchemaObjectNode {
  readonly [field: string]: SchemaNode | undefined;
}

/**
 * The contract every entity schema fulfils. `EntitySchema` implements it.
 *
 * Types refer to this interface instead of to the class. It has no `define`
 * method and no methods that mention `Definition` in a parameter, so it is
 * covariant in all three parameters: an entity schema with any input, key and
 * definition is assignable to the bare `EntitySchemaNode`.
 */
export interface EntitySchemaNode<
  Input extends object = object,
  Key extends string = string,
  Definition extends SchemaObjectNode = SchemaObjectNode
> {
  /**
   * Compile-time carrier for the `Input` type parameter.
   *
   * Why this exists:
   * 1) Identity anchor:
   *    Reserves a field where the entity's data type is attached in type
   *    space. `key` and `definition` are real properties; `Input` appears
   *    only in method signatures and could not be read back otherwise.
   * 2) Runtime silence:
   *    The field is optional, so no schema object has to assign it, and the
   *    type does not claim a value that is not there.
   *
   * Why no `unique symbol`:
   * - A plain optional field keeps the exported declarations portable. A
   *   symbol key carries an identity that has to survive across package
   *   boundaries.
   *
   * Read it through `InputOf`, not by index.
   */
  readonly INPUT_TYPE_ANCHOR?: Input;
  readonly key: Key;
  readonly definition: Definition;

  normalize(input: Input, visitor: Normalizer): EntityId | undefined;
  denormalize(entity: EntityFields, visitor: Denormalizer): EntityFields;
  fallback(id: EntityId): object | undefined;
}

// ============================================================================
// SCHEMA INPUT DEFINITIONS (what a schema for a given data type may look like)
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
    ? EntitySchemaNode<U> | InlineObjectSchema<U>
    : never;

/**
 * A plain (non-entity) object schema for `U`, offered only when `U` has at
 * least one object-valued field to describe.
 *
 * Without that condition the definition of a flat type is `{}`, and `{}`
 * accepts every object, so a field typed `User` would take a schema for any
 * other entity without complaint.
 */
type InlineObjectSchema<U> = [keyof EntitySchemaDefinition<U>] extends [never]
  ? never
  : EntitySchemaDefinition<U>;

export type Schema<T> = ProcessSchemaType<NonNullable<T>>;

/**
 * Turns every field a definition names, but the entity type does not offer as
 * a relation, into `never`.
 *
 * Used in the constraint of the definition parameter of `entity()` and
 * `define()` (`D extends ... & NoUnknownFields<Input, D>`), it makes a
 * misspelt or primitive field a compile error:
 *
 *   schema<Post>().entity('posts', { coments: [commentEntity] })
 *   // error: 'coments' is not assignable to never
 *
 * A plain `extends EntitySchemaDefinition<Input>` constraint cannot do this:
 * extra properties are allowed by assignability, so the stray field would be
 * accepted and then silently never normalized.
 */
export type NoUnknownFields<Input, Definition> = {
  [K in Exclude<keyof Definition, keyof EntitySchemaDefinition<Input>>]: never;
};

// ============================================================================
// STRUCTURAL ENTITY MATCHER
// ============================================================================

/**
 * The three properties that carry an entity schema's type parameters.
 *
 * The type engine below asks "is `S` an entity schema?" against this shape and
 * then reads `InputOf<S>`, `S['key']` and `S['definition']`. That is three
 * property lookups.
 *
 * Why not match against the class (`EntitySchema<infer Input, ...>`):
 * - The compiler would compare every member of the class, methods included.
 *   That works, but costs about half as much compiler work again.
 * - It would tie the type engine to the implementation: a change to any
 *   method of the class could change what the engine accepts.
 *
 * `INPUT_TYPE_ANCHOR` is optional (see `EntitySchemaNode`), so what tells an
 * entity schema apart here is `key` being a string and `definition` being an
 * object.
 */
type EntitySchemaShape = {
  readonly INPUT_TYPE_ANCHOR?: object;
  readonly key: string;
  readonly definition: object;
};

/**
 * The entity data type an entity schema describes.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: its `Input` type parameter
 *
 * Step-by-step:
 * 1) Read phase:
 *    `S['INPUT_TYPE_ANCHOR']`
 *    - The anchor is optional, so reading it gives `Input | undefined`.
 *
 * 2) Strip phase:
 *    `NonNullable<...>`
 *    - Removes the `undefined` that only the `?` added.
 *
 * Example outcomes:
 * - `InputOf<typeof postEntity>` -> `Post`
 */
type InputOf<S extends EntitySchemaShape> = NonNullable<S['INPUT_TYPE_ANCHOR']>;

// ============================================================================
// THE NATIVELY LAZY TYPE ENGINE (No eager generic helpers!)
// ============================================================================

/**
 * WIDE SCHEMA KILL SWITCH
 *
 * `true` when `S` is not a specific schema but "some schema": the bare
 * `SchemaNode`, or an untyped value. Such a type matches the entity, array and
 * object branch all at once, and each of those leads back to "some schema", so
 * the engine below would expand forever (TS2589).
 *
 * The compiler produces these on its own: it substitutes the constraint
 * `SchemaNode` when it inspects a generic `S extends SchemaNode`, and an
 * untyped placeholder when it checks an overload against its implementation.
 * Each of the three engine types asks this first and answers with its widest
 * honest result instead of recursing.
 *
 * How it decides:
 * - `unknown extends S`: `S` is untyped.
 * - `[SchemaNode] extends [S]`: every kind of schema fits into `S`. That is
 *   also true of the empty definition `{}`, which is a perfectly specific
 *   schema ("no relations"). `{}` additionally accepts a `string`, the bare
 *   `SchemaNode` does not, and that is what tells the two apart.
 */
type IsWideSchema<S> = unknown extends S
  ? true
  : [SchemaNode] extends [S]
    ? string extends S
      ? false
      : true
    : false;

// ----------------------------------------------------------------------------
// UNION DISTRIBUTION
//
// Every engine type below starts with `S extends unknown ? ... : never`,
// marked `// Union distribution`. It uses `S extends unknown` to distribute
// the conditional over union members, evaluating each schema variant
// independently.
//
// Why distribution matters for unions:
// - The fields of an entity definition reach the engine as ONE union. For
//   `{ author: userEntity, tags: [tagEntity] }` that union is
//   `EntitySchema<User> | EntitySchema<Tag>[]`.
// - Different variants take different branches (entity, array, object).
// - The schema must be evaluated per variant and then re-unioned.
//
// Distributive conditional (TypeScript pattern):
// - `S extends unknown ? ... : never` is the pattern explained in full at
//   `KeysOfUnion` in `utils/type-utils` (Trigger, Effect, Why `unknown`).
// ----------------------------------------------------------------------------

/**
 * 1. ExtractInputType
 * Mathematically reverses a schema to determine the original input type.
 *
 * For "some schema" the input is "some object": a schema only ever describes
 * object-valued positions.
 */
export type ExtractInputType<S> =
  IsWideSchema<S> extends true
    ? object // KILL SWITCH: wide schema
    : ExtractInputTypeOf<S>;

type ExtractInputTypeOf<S> = S extends unknown // Union distribution
  ? S extends EntitySchemaShape
    ? InputOf<S>
    : S extends readonly (infer Element)[]
      ? ExtractInputType<Element>[]
      : S extends object
        ? { [K in keyof S]: ExtractInputType<S[K]> }
        : never
  : never;

/**
 * 2. NormalizedEntitiesUnion
 * Builds the database bucket structures.
 *
 * Three kill switches keep the recursion finite:
 * - `IsWideSchema<S>`: "some schema" names no buckets.
 * - `S extends CircularMark`: a self-reference, evaluated lazily and FIRST.
 *   The check has two jobs:
 *   1) A schema type that contains ITSELF would be walked forever (TS2589).
 *      The mark ends the walk. `define()` does not produce such a type, but
 *      one can be written by hand:
 *        interface CommentSchema extends EntitySchemaNode<
 *          Comment, 'comments', { replies: (CommentSchema & CircularMark)[] }
 *        > {}
 *   2) `define(self => ...)` hands out `self` as the schema was BEFORE that
 *      call, plus the mark. That copy is outdated: its definition lacks the
 *      relation being defined. This walk would end on its own, but the copy
 *      would add a second, wrong shape for the same bucket
 *      (`replies?: Comment[]` next to `replies?: string[]`).
 * - `string extends keyof S`: an object schema that is only known as "some
 *   fields" (`SchemaObjectNode` itself) has no finite list of fields to walk.
 */
export type NormalizedEntitiesUnion<S> =
  IsWideSchema<S> extends true
    ? never // KILL SWITCH: wide schema
    : NormalizedEntitiesUnionOf<S>;

type NormalizedEntitiesUnionOf<S> = S extends unknown // Union distribution
  ? S extends CircularMark
    ? never // KILL SWITCH: self-reference (two jobs, see above)
    : S extends EntitySchemaShape
      ?
          | Record<
              S['key'],
              Dictionary<NormalizedEntity<InputOf<S>, S['definition']>>
            >
          | NormalizedEntitiesUnion<S['definition']>
      : S extends readonly (infer Element)[]
        ? NormalizedEntitiesUnion<Element>
        : S extends object
          ? string extends keyof S
            ? never // KILL SWITCH: no finite field list
            : NormalizedEntitiesUnion<NonNullable<ValueOf<S>>>
          : never
  : never;

/**
 * 3. NormalizedResult
 * Replaces nested objects with their String IDs.
 *
 * For "some schema" the result is one of the three things normalizing an
 * object can produce: an id (or none, for an entity without one), a list, or
 * an object.
 */
export type NormalizedResult<I, S> = I extends object
  ? IsWideSchema<S> extends true
    ? EntityId | object | undefined // KILL SWITCH: wide schema
    : NormalizedResultOf<I, S>
  : I;

type NormalizedResultOf<I, S> = I extends object
  ? S extends unknown // Union distribution
    ? S extends EntitySchemaShape
      ? EntityIdType<S>
      : S extends readonly (infer ElementSchema)[]
        ? I extends readonly (infer Item)[]
          ? NormalizedResult<Item, ElementSchema>[]
          : never
        : S extends object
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
 * Extracts the `id` property type from an entity schema's Input.
 *
 * Reads `Input` through `InputOf`.
 */
export type EntityIdType<E> = E extends EntitySchemaShape
  ? InputOf<E> extends { id: infer Id }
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
 * The user-facing normalized entity type derived from an entity schema.
 */
export type EntityType<E> = E extends EntitySchemaShape
  ? NormalizedEntity<InputOf<E>, E['definition']>
  : never;

// The bucket merge (`MergeBuckets` and its three helper types) lives in
// `./types.buckets`, shared with the other versions of the engine.

/**
 * Produces a single consolidated entity dictionary from a union.
 *
 * For "some schema" the buckets are not known statically: `Entities`.
 */
export type NormalizedEntities<S> =
  IsWideSchema<S> extends true
    ? Entities
    : MergeBuckets<NormalizedEntitiesUnion<S>>;

// ============================================================================
// RELATION PATHS (which fields of an entity a schema declares as relations)
// ============================================================================

/**
 * Dotted paths of the LIST relations a definition declares.
 *
 *   { author: userEntity, comments: [commentEntity], meta: { reviewers: [userEntity] } }
 *   // -> 'comments' | 'meta.reviewers'
 *
 * - A list of entities contributes its path.
 * - A single entity (`author`) is a relation, but not a list: no path.
 * - A plain object schema is entered, and its fields get a dotted prefix.
 * - Anything else, including a list of plain objects, contributes nothing.
 *
 * This is the type-level twin of `describeEntityRelations` in the adapter,
 * which reads the same information from the schema at runtime.
 */
export type ListRelationPath<
  Definition,
  Prefix extends string = ''
> = string extends keyof Definition
  ? string // KILL SWITCH: no finite field list, any path may be one
  : {
      [K in keyof Definition & string]: ListRelationPathOfField<
        NonNullable<Definition[K]>,
        `${Prefix}${K}`
      >;
    }[keyof Definition & string];

type ListRelationPathOfField<
  FieldSchema,
  Path extends string
> = FieldSchema extends EntitySchemaShape
  ? never
  : FieldSchema extends readonly (infer Element)[]
    ? Element extends EntitySchemaShape
      ? Path
      : never
    : FieldSchema extends object
      ? ListRelationPath<FieldSchema, `${Path}.`>
      : never;

/**
 * Walks a schema like `NormalizedEntitiesUnion` does, but collects, per
 * bucket, the list relation paths instead of the entity shape.
 *
 * `S extends CircularMark` has the first of its two jobs here (see
 * `NormalizedEntitiesUnion`): it ends the walk for a schema type that
 * contains itself. For a `define(self => ...)` self-reference it changes
 * nothing in this walk: the outdated copy only repeats paths already found.
 */
type ListRelationPathsUnion<S> =
  IsWideSchema<S> extends true
    ? never // KILL SWITCH: wide schema
    : ListRelationPathsUnionOf<S>;

type ListRelationPathsUnionOf<S> = S extends unknown // Union distribution
  ? S extends CircularMark
    ? never // KILL SWITCH: self-reference (see above)
    : S extends EntitySchemaShape
      ?
          | Record<S['key'], ListRelationPath<S['definition']>>
          | ListRelationPathsUnion<S['definition']>
      : S extends readonly (infer Element)[]
        ? ListRelationPathsUnion<Element>
        : S extends object
          ? string extends keyof S
            ? never // KILL SWITCH: no finite field list
            : ListRelationPathsUnion<NonNullable<ValueOf<S>>>
          : never
  : never;

/**
 * For every bucket a schema reaches: the list relation paths of its entities.
 *
 *   ListRelationPathsByBucket<[typeof postEntity]>
 *   // -> { posts: 'comments'; comments: 'votes' | 'replies'; users: never; ... }
 *
 * For "some schema" nothing is known statically, so every bucket may have any
 * path: `Record<string, string>`.
 */
export type ListRelationPathsByBucket<S> =
  IsWideSchema<S> extends true
    ? Record<string, string>
    : MergeBuckets<ListRelationPathsUnion<S>>;

/**
 * Represents the complete normalized output payload.
 */
export type NormalizedData<I, S> = {
  result: NormalizedResult<I, S>;
  entities: NormalizedEntities<S>;
};
