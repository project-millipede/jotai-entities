// ============================================================================
// COMMON TYPES
// ============================================================================
//
// Shared by all files of the type engine: the base types, what a schema is,
// what a schema for a given data type may look like, and the guard for "some
// schema".
// ============================================================================

import type { ExtendsStrict } from 'type-fest';
import type { EntityPlan } from '../schema-plan';

// ============================================================================
// BASE TYPES & UTILS
// ============================================================================

/**
 * Dictionary<T>
 * -------------
 * Values of one type, stored by id. This is the shape of one bucket.
 *
 *   {
 *     'u1': { id: 'u1', name: 'Jane' },
 *     'u2': { id: 'u2', name: 'Bob' }
 *   }
 *
 * Why `T | undefined`:
 * - Any string can be used to look something up, but not every string is an
 *   id that exists. Reading `users['nope']` gives `undefined` at runtime, and
 *   the type says so, so the caller has to check before using the value.
 *
 * Example outcomes:
 * - `Dictionary<User>['u1']` -> `User | undefined`
 */
export type Dictionary<T> = { [id: string]: T | undefined };

/**
 * EntityId
 * --------
 * What identifies an entity inside its bucket: the value of its `id` field.
 *
 * - Always a string. Inside a bucket the id is the key of a plain object, so
 *   the key and the entity's own `id` field hold the same value.
 * - `schema<T>()` does not accept a data type whose `id` is anything else,
 *   and `normalize` throws a `TypeError` for an entity whose `id` is present
 *   but not a string.
 * - Numbers are not accepted: the merge engine and the adapter
 *   work with string ids only.
 *
 * Example:
 *   normalize([{ id: 'u7', name: 'Jane' }], [userEntity])
 *   // result:   ['u7']
 *   // entities: { users: { u7: { id: 'u7', name: 'Jane' } } }
 */
export type EntityId = string;

/**
 * CircularMark
 * ------------
 * Marks a schema as a reference to itself.
 *
 * Suppose we have an entity schema for "Comment" that references itself, like
 * a typical nested comment thread. During definition, we do:
 *
 *   const commentEntity = schema<Comment>()
 *     .entity('comments', {})
 *     // The callback receives `self` as `this & CircularMark`
 *     .define(self => ({
 *       replies: [self],
 *     }));
 *
 * The mark exists only in the type system. What the engine does with a marked
 * schema, and why, is explained at `SkipSelfReference` and `ResolveSchema` in
 * `./types.atomic`.
 */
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
 *   ArraySchemaNode    [postEntity]
 *   ObjectSchemaNode   { voter: userEntity }
 */
export type SchemaNode = EntitySchemaNode | ArraySchemaNode | ObjectSchemaNode;

/** A list schema. Only the first element is consulted. */
export type ArraySchemaNode = readonly SchemaNode[];

/** A plain object schema: field name to the schema of that field. */
export interface ObjectSchemaNode {
  readonly [field: string]: SchemaNode | undefined;
}

/**
 * EntityDefinition
 * ----------------
 * The relations of one entity: field name to the schema of what that field
 * holds, for example `{ author: userEntity, comments: [commentEntity] }`.
 *
 * It is the same type as `ObjectSchemaNode`, under a second name. The name
 * says what the object is used for:
 *
 * 1. `EntityDefinition`: the relations of an entity.
 * 2. `ObjectSchemaNode`: a plain object inside a schema, for example
 *    `{ voter: userEntity }` for a nested field.
 */
export type EntityDefinition = ObjectSchemaNode;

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
  Definition extends EntityDefinition = EntityDefinition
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

  getId(input: Input): EntityId;
  fallback(id: EntityId): object | undefined;
  /**
   * Locks the definition and compiles its plan: `define` may repeat its
   * relations afterwards, and may not change them. See
   * `EntitySchema.lockDefinition`.
   */
  lockDefinition(): void;
  /**
   * The plan of this schema, there once the schema is locked. See
   * `EntitySchema.plan`.
   */
  readonly plan: EntityPlan;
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
 * Top-level schema generator based on raw data type T. It determines the
 * appropriate schema type based on the shape of T.
 *
 * It uses a conditional type to check whether T is an array:
 *
 *   [U] extends [readonly (infer Element)[]]
 *
 * Explanation of this condition:
 *   - The tuple [U] is used to avoid unwanted distribution when U is a union.
 *   - It checks if U is assignable to an array type. If so, it uses the
 *     `infer` keyword to extract the element type.
 *
 * If U is an array, the schema is an array of schemas for the element type.
 * If U is an object, it is either an entity schema or a plain object schema
 * with nested object properties.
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
 * Used in `OnlyKnownFields` and `DefinitionAsObject`, which type the
 * definition parameter of `entity()` and `define()`, it makes a misspelt or
 * primitive field a compile error:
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

/**
 * EntityDefinitionFor<Input>
 * --------------------------
 * The definitions that are allowed for an entity whose data has the type
 * `Input`. `entity()` and `define()` use it as the upper bound of their
 * definition type parameter. It combines two checks:
 *
 * 1. `EntitySchemaDefinition<Input>`: a field that `Input` has gets a schema
 *    that fits its type. For `author: User` that is a schema for `User`.
 * 2. `EntityDefinition`: every value is a schema. `EntitySchema` requires
 *    this of its definition.
 *
 * Two things it does not do:
 *
 * 1. It accepts a field that `Input` does not have. `OnlyKnownFields`
 *    rejects that.
 * 2. Because of check 2 it rejects a definition whose type was declared
 *    with `interface`, see
 *    `docs/issues/interfaces-rejected-by-index-signatures.md`.
 *
 * @example
 * type Post = { id: string; title: string; author: User };
 * // EntityDefinitionFor<Post> accepts:
 * //   {}
 * //   { author: userEntity }
 * // and rejects:
 * //   { author: commentEntity }  a schema for another type
 */
export type EntityDefinitionFor<Input> = EntitySchemaDefinition<Input> &
  EntityDefinition;

/**
 * OnlyKnownFields<Input, Definition>
 * ----------------------------------
 * The definition as it was written, with one more check: every field it
 * names has to be a field of `Input` that can hold a relation. `entity()`
 * uses it as the type of its definition parameter, `define()` for the
 * result of its function form (`DefinitionAsFunction`).
 *
 * 1. A misspelt field is a compile error.
 * 2. A field of `Input` that holds a plain value (a string, a number) is a
 *    compile error as well: it cannot be a relation.
 * 3. A correct definition passes through unchanged.
 *
 * How it works: `NoUnknownFields` gives every such field the type `never`,
 * and no schema can be assigned to `never`.
 *
 * @example
 * type Post = { id: string; title: string; author: User };
 * schema<Post>().entity('posts', { author: userEntity }); // accepted
 * schema<Post>().entity('posts', { autor: userEntity }); // error: misspelt
 * schema<Post>().entity('posts', { title: userEntity }); // error: a string
 */
export type OnlyKnownFields<Input, Definition> = Definition &
  NoUnknownFields<Input, Definition>;

/**
 * DefinitionAsObject<Input, Definition>
 * -------------------------------------
 * The definition given to `define()` as an object. Used when every schema
 * it names exists already.
 *
 * 1. A field that `Input` does not have, or one that holds a plain value,
 *    is a compile error (`NoUnknownFields`).
 * 2. It is `Definition` written out field by field, and so the same type as
 *    `Definition`. The reason is TypeScript 6: `define()` takes an object or
 *    a function, and where `Definition` stands bare in the object form,
 *    TypeScript 6 also takes a function that is passed as a candidate for
 *    `Definition`, finds that it is no definition, and gives up. Every
 *    `define(self => …)` is then an error. A type written out field by field
 *    is not matched against a function. TypeScript 7 does not need this.
 *
 * @example
 * commentEntity.define({ author: userEntity });
 */
export type DefinitionAsObject<Input, Definition> = {
  [Field in keyof Definition]: Definition[Field];
} & NoUnknownFields<Input, Definition>;

/**
 * DefinitionAsFunction<Self, Input, Definition>
 * ---------------------------------------------
 * The definition given to `define()` as a function. Used when a relation
 * points at the schema that is being defined: the function is given that
 * schema as `self` and returns the definition.
 *
 * 1. At run time `self` is the schema `define()` was called on, the same
 *    object.
 * 2. Its type is `Self & CircularMark`. `Self` is the schema as it was
 *    before this `define`, so its type does not know the relations that are
 *    being added.
 * 3. `CircularMark` exists in the types only. It says "this field points
 *    back at the entity that is being defined". The types that work out the
 *    normalized data stop at a marked field and use the finished entity;
 *    without the mark they would read the older `Self` and produce a second,
 *    incomplete version of the entity.
 * 4. The mark stays on the field that points back, inside `Definition`. The
 *    schema `define()` returns is not marked.
 * 5. A field that `Input` does not have, or one that holds a plain value,
 *    is a compile error (`OnlyKnownFields`).
 *
 * @example
 * commentEntity.define(self => ({ comments: [self] }));
 */
export type DefinitionAsFunction<Self, Input, Definition> = (
  self: Self & CircularMark
) => OnlyKnownFields<Input, Definition>;

/**
 * DefineArgument<Self, Input, Definition>
 * ---------------------------------------
 * What `define()` takes: the relations to add to an entity schema, written
 * in one of two ways.
 *
 * 1. `DefinitionAsObject`: `{ author: userEntity }`.
 * 2. `DefinitionAsFunction`: `self => ({ comments: [self] })`.
 */
export type DefineArgument<Self, Input, Definition> =
  | DefinitionAsObject<Input, Definition>
  | DefinitionAsFunction<Self, Input, Definition>;

// ============================================================================
// SOME SCHEMA (the guard for a schema that is not known specifically)
// ============================================================================

/**
 * Wide-schema recursion guard
 *
 * Checks whether `S` is too broad to extract a specific data model.
 *
 * 1) When the guard applies
 *    A caller may know only `SchemaNode`. The schema type may also be
 *    unknown while TypeScript checks an overload against its implementation.
 *
 * 2) Why recursion stops
 *    A list element or object field inside `SchemaNode` can itself be
 *    `SchemaNode`. Following those types can reach TypeScript's
 *    instantiation depth limit (TS2589).
 *
 * 3) Which fallback is used
 *    Each caller of this guard chooses its fallback. For example,
 *    `ExtractInputType<SchemaNode>` gives `object`, while
 *    `NormalizedEntities<SchemaNode>` gives `Entities`.
 *
 * How it decides:
 * - If `string extends S`, use `ExtendsStrict<unknown, S>`. Both `unknown`
 *   and `any` accept every value. The empty schema `{}` also accepts strings
 *   in TypeScript, but excludes null and undefined. It stays concrete
 *   because it declares no fields.
 * - Otherwise, `ExtendsStrict<SchemaNode, S>` checks whether the entire
 *   `SchemaNode` union is assignable to `S`. This gives `true` for
 *   `SchemaNode` and `false` for a particular entity schema.
 *
 * @example
 * type Unspecified = IsWideSchema<SchemaNode>; // true
 * type Untyped = IsWideSchema<unknown>;        // true
 * type AnyObject = IsWideSchema<object>;       // true
 * type Empty = IsWideSchema<{}>;               // false
 */
export type IsWideSchema<S> =
  string extends S
    ? ExtendsStrict<unknown, S>
    : ExtendsStrict<SchemaNode, S>;
