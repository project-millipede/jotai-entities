import type { Simplify, ValueOf } from 'type-fest';
import type { Denormalizer } from '../denormalize';
import type { Normalizer } from '../normalize';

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
   * Phantom carrier for the `Input` type parameter. Type-only: it is never
   * read or written at runtime. See `EntitySchemaShape`.
   */
  readonly _Input: Input;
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
 * then reads `S['_Input']`, `S['key']` and `S['definition']`. That is three
 * property lookups. Matching against the full `EntitySchemaNode` would compare
 * the definition recursively on every step, and inferring from the class
 * (`EntitySchema<infer Input, ...>`) walks every member and does not terminate
 * on a self-referencing schema (TS2589).
 */
type EntitySchemaShape = {
  readonly _Input: object;
  readonly key: string;
  readonly definition: object;
};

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

type ExtractInputTypeOf<S> = S extends unknown // Distribution Door
  ? S extends EntitySchemaShape
    ? S['_Input']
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
 * - `string extends keyof S`: an object schema that is only known as "some
 *   fields" (`SchemaObjectNode` itself) has no finite list of fields to walk.
 */
export type NormalizedEntitiesUnion<S> =
  IsWideSchema<S> extends true
    ? never // KILL SWITCH: wide schema
    : NormalizedEntitiesUnionOf<S>;

type NormalizedEntitiesUnionOf<S> = S extends unknown // Distribution Door
  ? S extends CircularMark
    ? never // KILL SWITCH: Stops infinite recursion safely
    : S extends EntitySchemaShape
      ?
          | Record<
              S['key'],
              Dictionary<NormalizedEntity<S['_Input'], S['definition']>>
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
  ? S extends unknown // Distribution Door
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
 * Reads `Input` off the `_Input` phantom.
 */
export type EntityIdType<E> = E extends EntitySchemaShape
  ? E['_Input'] extends { id: infer Id }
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
  ? NormalizedEntity<E['_Input'], E['definition']>
  : never;

// ----------------------------------------------------------------------------
// BUCKET MERGE
//
// The engine above produces one "single-bucket record" per entity schema it
// reaches, as a union. The four types below turn that union into one object
// with all buckets. Each type does ONE thing; `MergeBuckets` composes them.
//
//   BucketKeyOf      which bucket names are there?
//   BucketRecordOf   which record holds the bucket with this name?
//   BucketValueOf    what is stored in that bucket?
//   MergeBuckets     one property per name, typed with that value
//
// Terms:
// - Bucket: the place where all entities of ONE type are stored, keyed by id.
//   Its name is the key given to the schema: `entity('posts', ...)` stores its
//   entities in the bucket named `posts`.
//
//     { p1: { id: 'p1', ... }, p2: { id: 'p2', ... } }   // the `posts` bucket
//
// - Single-bucket record: an object type with exactly ONE property, the bucket
//   name, whose value is that bucket.
//
//     Record<'posts', Dictionary<NormalizedPost>>
//     // the same as { posts: Dictionary<NormalizedPost> }
//
// The examples below all use this union:
//
//   type Buckets =
//     | Record<'posts', Dictionary<NormalizedPost>>
//     | Record<'users', Dictionary<NormalizedUser>>
//     | Record<'comments', Dictionary<NormalizedComment>>;
// ----------------------------------------------------------------------------

/**
 * Step 1 of the bucket merge: collect the bucket names.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records
 * - Result: the union of all bucket names
 *
 * Step-by-step:
 * 1) Split phase:
 *    `Union extends unknown ? ... : never`
 *    - `Union` stands alone in front of `extends`, so the condition is applied
 *      to every member of the union separately.
 *    - `extends unknown` is true for every type. It decides nothing; it is
 *      there only to trigger the split.
 *
 * 2) Key phase:
 *    `keyof Union`
 *    - Inside the true branch, `Union` stands for ONE member.
 *    - Reads the key of that one record, which is its bucket name.
 *
 * 3) Collect phase:
 *    - The answers of all members are joined back into one union.
 *    - `: never` is the branch for "condition false". It is never taken.
 *
 * Why the split phase is needed:
 * - Without it, `keyof Buckets` asks for the keys that EVERY member has.
 * - The three records share no key, so the answer would be `never`.
 *
 * Example outcomes:
 * - `BucketKeyOf<Buckets>` -> `'posts' | 'users' | 'comments'`
 * - `BucketKeyOf<Record<'posts', X>>` -> `'posts'`
 * - `BucketKeyOf<never>` -> `never` (no members, so nothing to collect)
 * - `keyof Buckets` -> `never` (the version without the split)
 */
type BucketKeyOf<Union> =
  // Split the union into its members.
  Union extends unknown
    ? // Read the bucket name of this one member.
      keyof Union
    : never;

/**
 * Step 2 of the bucket merge: select the record that holds one bucket.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records, and `Name`, one bucket
 *   name
 * - Result: the member of `Union` that has a bucket called `Name`
 *
 * Step-by-step:
 * 1) Pattern phase:
 *    `Record<Name, unknown>`
 *    - Describes "an object with a property `Name`, whatever its value".
 *
 * 2) Filter phase:
 *    `Extract<Union, ...>`
 *    - Keeps the members of `Union` that fit the pattern.
 *    - Drops all other members.
 *
 * Example outcomes:
 * - `BucketRecordOf<Buckets, 'users'>` ->
 *   `Record<'users', Dictionary<NormalizedUser>>`
 * - `BucketRecordOf<Buckets, 'votes'>` -> `never` (no record has that bucket)
 */
type BucketRecordOf<Union, Name extends PropertyKey> = Extract<
  Union,
  Record<Name, unknown>
>;

/**
 * Step 3 of the bucket merge: read what one bucket holds.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records, and `Name`, one bucket
 *   name
 * - Result: the value stored under `Name`
 *
 * Step-by-step:
 * 1) Select phase:
 *    `BucketRecordOf<Union, Name>`
 *    - Picks the record that holds the bucket (see `BucketRecordOf`).
 *
 * 2) Read phase:
 *    `...[Name]`
 *    - Reads the value of the property `Name` in that record.
 *
 * Example outcomes:
 * - `BucketValueOf<Buckets, 'users'>` -> `Dictionary<NormalizedUser>`
 * - `BucketValueOf<Record<'posts', 'comments'> | Record<'users', never>,
 *   'posts'>` -> `'comments'`
 */
type BucketValueOf<Union, Name extends PropertyKey> = BucketRecordOf<
  Union,
  Name
>[Name];

/**
 * Step 4 of the bucket merge: one record with all buckets.
 *
 * Contract:
 * - Input: `Union`, a union of single-bucket records
 * - Result: one object type with one property per bucket
 *
 * Step-by-step:
 * 1) Name phase:
 *    `BucketKeyOf<Union>`
 *    - Collects every bucket name in the union.
 *
 * 2) Map phase:
 *    `{ [Name in ...]: ... }`
 *    - Creates one property per bucket name.
 *    - Inside the braces, `Name` is ONE bucket name.
 *
 * 3) Value phase:
 *    `BucketValueOf<Union, Name>`
 *    - Types the property with what that bucket holds.
 *
 * Worked example for `MergeBuckets<Buckets>`:
 *
 *   // 1) Name:  'posts' | 'users' | 'comments'
 *   // 2) Map:   three properties: posts, users, comments
 *   // 3) Value: posts    -> Dictionary<NormalizedPost>
 *   //           users    -> Dictionary<NormalizedUser>
 *   //           comments -> Dictionary<NormalizedComment>
 *
 * Case 1 — Entity buckets (used by `NormalizedEntities`)
 * - Each record holds the dictionary of one entity type.
 * - Result: the type of `normalize(...).entities`, so that
 *   `entities.users['u1']` is a `NormalizedUser | undefined`.
 *
 * Case 2 — Relation paths per bucket (used by `ListRelationPathsByBucket`)
 * - Each record holds the path names of one entity type.
 * - The merge is the same; only the values differ.
 *
 * Case 3 — No buckets
 * - `Union` is `never`: the schema reaches no entity.
 * - There is no bucket name to map over, so the result has no properties.
 *
 * Example outcomes:
 * - `MergeBuckets<Buckets>` ->
 *   `{ posts: Dictionary<NormalizedPost>; users: Dictionary<NormalizedUser>;
 *   comments: Dictionary<NormalizedComment> }`
 * - `MergeBuckets<Record<'posts', 'comments'> | Record<'comments', 'votes' |
 *   'replies'> | Record<'users', never>>` ->
 *   `{ posts: 'comments'; comments: 'votes' | 'replies'; users: never }`
 * - `MergeBuckets<never>` -> `{}`
 *
 * Note:
 * - A mapped type is an object by construction. Generic code that only needs
 *   to know "this is an object" (the bound adapters passing a payload to
 *   ingest) gets that answer without the compiler expanding `Union` first.
 */
type MergeBuckets<Union> = {
  [Name in BucketKeyOf<Union>]: BucketValueOf<Union, Name>;
};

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
 */
type ListRelationPathsUnion<S> =
  IsWideSchema<S> extends true
    ? never // KILL SWITCH: wide schema
    : ListRelationPathsUnionOf<S>;

type ListRelationPathsUnionOf<S> = S extends unknown // Distribution Door
  ? S extends CircularMark
    ? never // KILL SWITCH: Stops infinite recursion safely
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
