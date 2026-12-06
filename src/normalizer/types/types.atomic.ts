import type {
  ExtendsStrict,
  And,
  If,
  IsNever,
  Not,
  IterableElement,
  UnknownArray,
  ValueOf
} from 'type-fest';
import type { NormalizedEntity } from './types.result';
import type {
  CircularMark,
  Dictionary,
  Entities,
  IsWideSchema
} from './types.common';
import type { BucketKeyOf, BucketValueOf } from './types.buckets';
import type { EntitySchemaShape, InputOf } from './types.shape';

// ============================================================================
// LAYER 1: Filter (self-references are taken out before anything else)
// ============================================================================

/**
 * SkipSelfReference<S>
 * --------------------
 * Hands the schema `S` back, unless it is a self-reference.
 *
 * Contract:
 * - Input: `S`, a single schema
 * - Result: `S` itself, or `never` if `S` carries the circular mark
 *
 * Where the mark comes from:
 * - `CircularMark` is the type `{ __mark: 'circular' }`. It exists only at the
 *   type level; no schema object has that property at runtime.
 * - `define(self => ...)` hands the schema to its callback typed as
 *   `this & CircularMark`. That is the only place the library adds the mark.
 *
 * Step-by-step:
 * 1) Match phase:
 *    `S extends CircularMark`
 *    - Checks whether `S` has the marker property.
 *
 * 2) Resolution phase:
 *    `? never : S`
 *    - Match success -> `never` (the self-reference is dropped)
 *    - Match failure -> `S`, unchanged
 *
 * Example:
 * ```ts
 * type Comment = { id: string; body: string; replies?: Comment[] };
 *
 * const commentEntity = schema<Comment>()
 *   .entity('comments', {})
 *   .define(self => ({ replies: [self] }));
 *
 * // `self` inside the callback, and so each element of `replies`:
 * //   EntitySchema<Comment, 'comments', {}> & CircularMark
 * ```
 *
 * Example outcomes:
 * - `SkipSelfReference<typeof commentEntity>` -> `typeof commentEntity`
 *   (the schema itself is not marked)
 * - `SkipSelfReference<typeof commentEntity & CircularMark>` -> `never`
 *   (what `self` is)
 * - `SkipSelfReference<(typeof commentEntity & CircularMark)[]>` -> the list,
 *   unchanged (a list OF marked schemas is not itself marked; its element is)
 *
 * Why a filter and not a yes/no question:
 * - The consumer reads as one statement:
 *   `MatchSchema<SkipSelfReference<S>>`, "match the schema, skipping
 *   self-references".
 * - A boolean (`IsSelfReference<S>`) would need `If<Condition, A, B>` to be
 *   read. `If` receives both branches as arguments and computes them, so the
 *   Matcher would run even for the schema that is to be skipped.
 *
 * Note:
 * - This type only filters. The two things the skip achieves are explained
 *   at `ResolveSchema`.
 * - Earlier versions also asked `AnySchema extends S`. `AnySchema` no longer
 *   exists, so that check is gone.
 */
export type SkipSelfReference<S> = S extends CircularMark ? never : S;

// ============================================================================
// LAYER 2: Kind Detectors (Tuple-wrapped to PREVENT distribution)
// ============================================================================

/**
 * A schema comes in exactly three kinds. Each detector below answers `true`
 * for one of them:
 *
 * ```ts
 * const postEntity = schema<Post>().entity('posts', { author: userEntity });
 *
 * postEntity                              // an entity schema  -> IsEntity
 * [postEntity]                            // a list schema     -> IsArray
 * { feed: [postEntity], me: userEntity }  // an object schema  -> IsObject
 * ```
 *
 * What each detector answers:
 *
 *                              IsEntity   IsArray   IsObject
 *   postEntity                 true       false     false
 *   [postEntity]               false      true      false
 *   { feed: [postEntity] }     false      false     true
 *   {}                         false      false     true
 *   interface X { feed: ... }  false      false     true
 *   postEntity | [postEntity]  false      false     false
 *
 * Who asks: `RouteSchema` further down. It asks IsEntity first, then IsArray,
 * then IsObject, and sends the schema to the handler of the first `true`.
 *
 * Why `ExtendsStrict<S, X>` (type-fest) and not a plain `S extends X`:
 * - It asks about `S` AS A WHOLE and gives ONE answer. Written by hand it is
 *   `[S] extends [X] ? true : false`; the brackets are what stop a union from
 *   being taken apart.
 * - A plain `S extends X` would ask a union member by member and join the
 *   answers: `postEntity | [postEntity]` would give `true | false`, which is
 *   `boolean`. The router cannot act on "yes and no".
 * - With `ExtendsStrict`, that union is simply not an entity schema: `false`.
 *   This is the last row of the table. Taking such a union apart is not a
 *   detector's job; `ProcessSchema` does it before the router is asked.
 *
 * Note:
 * - `never` is none of the three kinds: every detector answers `false`.
 */

/**
 * IsEntity<S>
 * -----------
 * Is `S` an entity schema?
 *
 * How it decides:
 * - It looks for the three properties that carry an entity schema's type
 *   parameters: the data type anchor, `key` (the bucket name, a string) and
 *   `definition` (the relations, an object). See `EntitySchemaShape`.
 * - It does not ask "is `S` the `EntitySchema` class?". That keeps the type
 *   engine independent of the class and its methods.
 *
 * Example outcomes:
 * - `IsEntity<typeof postEntity>` -> `true`
 * - `IsEntity<(typeof postEntity)[]>` -> `false` (a list OF entity schemas)
 * - `IsEntity<{ feed: (typeof postEntity)[] }>` -> `false` (no `key`)
 */
export type IsEntity<S> = ExtendsStrict<S, EntitySchemaShape>;

/**
 * IsArray<S>
 * ----------
 * Is `S` a list schema?
 *
 * How it decides:
 * - `UnknownArray` (type-fest) is `readonly unknown[]`: "a list of anything,
 *   writable or readonly". Any array or tuple type fits.
 *
 * Example outcomes:
 * - `IsArray<(typeof postEntity)[]>` -> `true`
 * - `IsArray<readonly (typeof postEntity)[]>` -> `true`
 * - `IsArray<[]>` -> `true` (a list schema without an element schema)
 * - `IsArray<typeof postEntity>` -> `false`
 */
export type IsArray<S> = ExtendsStrict<S, UnknownArray>;

/**
 * EntityOrListSchema
 * ------------------
 * An entity schema or a list schema: the two kinds a plain object schema must
 * not be mistaken for.
 *
 * Why this exists:
 * - In JavaScript an entity schema and a list are objects too. "Is it an
 *   object?" alone cannot tell the third kind from the other two.
 * - So the object test is always asked in two steps: first rule out these
 *   two kinds, then ask for an object. `IsObject` and the three object
 *   handlers (`HandleObject` here, `ResultHandleObject`,
 *   `ExtractHandleObject`) all use this type for the first step.
 */
export type EntityOrListSchema = EntitySchemaShape | UnknownArray;

/**
 * IsObject<S>
 * -----------
 * Is `S` a plain object schema, i.e. field names mapped to schemas?
 *
 * How it decides:
 * 1) Rule-out phase:
 *    `ExtendsStrict<S, EntityOrListSchema>`
 *    - An entity schema or a list is not a plain object schema: `false`.
 *
 * 2) Object phase:
 *    `ExtendsStrict<S, object>`
 *    - Any other object is one.
 *
 * It does not matter how the object schema was written. An object literal,
 * a type alias and an `interface` all count.
 *
 * Example outcomes:
 * - `IsObject<{ feed: (typeof postEntity)[] }>` -> `true`
 * - `IsObject<FeedSchema>` -> `true`, also when `FeedSchema` is declared as
 *   `interface FeedSchema { feed: (typeof postEntity)[] }`
 * - `IsObject<{}>` -> `true` (an object schema with no fields)
 * - `IsObject<typeof postEntity>` -> `false`
 * - `IsObject<(typeof postEntity)[]>` -> `false`
 * - `IsObject<string>` -> `false`
 */
export type IsObject<S> = If<
  ExtendsStrict<S, EntityOrListSchema>,
  false,
  ExtendsStrict<S, object>
>;

// ============================================================================
// LAYER 3: Handlers
// ============================================================================

/**
 * OwnBucketOf<S>
 * --------------
 * The single-bucket record of ONE entity schema: its bucket name, mapped to
 * the dictionary of its normalized entities.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: `Record<bucket name, Dictionary<normalized entity>>`
 *
 * Step-by-step:
 * 1) Name phase:
 *    `S['key']`
 *    - The bucket name, as given to `entity('posts', ...)`.
 *
 * 2) Entity phase:
 *    `NormalizedEntity<InputOf<S>, S['definition']>`
 *    - Takes the entity's data type (`InputOf<S>`) and replaces every
 *      relation the definition names by the id of the related entity.
 *
 * 3) Bucket phase:
 *    `Dictionary<...>`, then `BucketCandidate<..., ...>`, then
 *    `Record<..., ...>`
 *    - A dictionary stores those entities by id.
 *    - `BucketCandidate` keeps the schema's definition next to them, so
 *      that the same schema reached with fewer relations can be told
 *      apart later.
 *    - The record puts that under the bucket name.
 *
 * Example:
 * ```ts
 * type Post = { id: string; title: string; author: User; comments: Comment[] };
 *
 * const postEntity = schema<Post>().entity('posts', {
 *   author: userEntity,
 *   comments: [commentEntity]
 * });
 *
 * type Result = OwnBucketOf<typeof postEntity>;
 * // Result:
 * //   Record<'posts', {
 * //     definition: { author: …; comments: … };
 * //     entities: Dictionary<{
 * //       id: string;
 * //       title: string;
 * //       author: string;       // was User, now the user's id
 * //       comments: string[];   // was Comment[], now the comments' ids
 * //     }>;
 * //   }>
 * ```
 */
type OwnBucketOf<S extends EntitySchemaShape> = Record<
  S['key'],
  BucketCandidate<
    S['definition'],
    Dictionary<NormalizedEntity<InputOf<S>, S['definition']>>
  >
>;

// ============================================================================
// BUCKET CANDIDATES (one bucket, typed from more than one definition)
// ============================================================================
//
// The examples in this section share one schema:
//
//   type Comment = { id: string; body: string; comments?: Comment[] };
//
//   const base = schema<Comment>().entity('comments');
//   const comment = base.define({ comments: [base] });
//
//   type Without = BucketCandidate<
//     {},
//     Dictionary<{ id: string; body: string; comments?: Comment[] }>
//   >;
//   type With = BucketCandidate<
//     { comments: (typeof base)[] },
//     Dictionary<{ id: string; body: string; comments?: string[] }>
//   >;
//
// `Without` is how `base` types the bucket `comments`, `With` is how
// `comment` types it. Both describe the same schema object.

/**
 * BucketCandidate<Definition, BucketEntities>
 * -------------------------------------------
 * One way a bucket can be typed: its entities, together with the
 * definition of the schema they were worked out from.
 *
 * 1. Why a bucket can have several: `define` returns the same schema under
 *    a new type, and every place that was given the schema earlier keeps
 *    the type it had then. One walk can therefore reach one schema under
 *    two types, with the added relations and without them.
 * 2. Why the definition is kept: the two type the bucket differently, and
 *    the entities alone do not show which one has more relations. The
 *    definition does (`IsContainedIn`).
 * 3. What it is not: a value. No object of this shape exists at run time;
 *    it only carries two types through the walk to
 *    `MergeBucketCandidates`.
 *
 * Type parameters:
 * - `Definition`: the definition of the entity schema, `S['definition']`.
 * - `BucketEntities`: the entities of that schema by id, relations
 *   replaced by ids as far as `Definition` names them.
 *
 * @example
 * // From `base`: no relation is known, `comments` stays nested.
 * type Without = BucketCandidate<
 *   {},
 *   Dictionary<{ id: string; body: string; comments?: Comment[] }>
 * >;
 *
 * @example
 * // From `comment`: the relation is known, `comments` holds ids.
 * type With = BucketCandidate<
 *   { comments: (typeof base)[] },
 *   Dictionary<{ id: string; body: string; comments?: string[] }>
 * >;
 */
type BucketCandidate<Definition, BucketEntities> = {
  definition: Definition;
  entities: BucketEntities;
};

/**
 * AnyBucketCandidate
 * ------------------
 * A bucket candidate of any definition and any entities.
 *
 * 1. What it is for: a type that is handed "something" can ask whether it
 *    is a candidate (`X extends AnyBucketCandidate`) and then read
 *    `X['definition']` and `X['entities']` by name.
 * 2. Why `unknown` twice: every definition and every dictionary is
 *    assignable to `unknown`, so every candidate matches, and nothing is
 *    assumed about either.
 *
 * @example
 * // Without extends AnyBucketCandidate  -> true
 * // With extends AnyBucketCandidate     -> true
 * // Dictionary<Comment> extends AnyBucketCandidate  -> false
 */
type AnyBucketCandidate = BucketCandidate<unknown, unknown>;

/**
 * HasAllOf<Other, Definition>
 * ---------------------------
 * `true` when `Other` has every relation that `Definition` has.
 *
 * 1. What is compared: two definitions, field by field. `Other` passes
 *    when it is assignable to `Definition`, which for objects means: it
 *    has each field of `Definition`, with a matching schema.
 * 2. More fields do not hurt: `Other` may name relations that `Definition`
 *    does not have.
 * 3. The order of the arguments matters: `HasAllOf<A, B>` and
 *    `HasAllOf<B, A>` are two different questions. `IsContainedIn` asks
 *    both.
 * 4. Why `ExtendsStrict` (type-fest) and not `Other extends Definition`:
 *    it gives a plain `true` or `false` and does not split a union into
 *    its members.
 *
 * @example
 * // HasAllOf<{ comments: (typeof base)[] }, {}>  -> true
 * //   the first has everything the empty definition has
 * // HasAllOf<{}, { comments: (typeof base)[] }>  -> false
 * //   the empty definition has no `comments`
 * // HasAllOf<{}, {}>                             -> true
 */
type HasAllOf<Other, Definition> = ExtendsStrict<Other, Definition>;

/**
 * IsContainedIn<Definition, Other>
 * --------------------------------
 * `true` when `Other` has everything `Definition` has, and more.
 *
 * 1. First condition, `HasAllOf<Other, Definition>`: `Other` has every
 *    relation of `Definition`.
 * 2. Second condition, `Not<HasAllOf<Definition, Other>>`: `Definition`
 *    does not have every relation of `Other`. Without it two equal
 *    definitions would contain each other, and both would be left out.
 * 3. Why this finds a schema from before a `define`: `define` types its
 *    result as the definition the schema had, together with the added
 *    one. The definition after it has all of the one before it, and the
 *    added relations on top.
 * 4. What else it finds: two different schema objects for one bucket,
 *    where one definition has all relations of the other. The types
 *    cannot tell that apart from a `define`.
 *
 * @example
 * // IsContainedIn<{}, { comments: (typeof base)[] }>  -> true
 * //   the second has `comments` on top
 * // IsContainedIn<{ comments: (typeof base)[] }, {}>  -> false
 * //   the empty definition does not have `comments`
 * // IsContainedIn<{}, {}>                             -> false
 * //   equal: neither has more
 * // IsContainedIn<{ author: … }, { comments: … }>     -> false
 * //   neither has the other's relation
 */
type IsContainedIn<Definition, Other> = And<
  HasAllOf<Other, Definition>,
  Not<HasAllOf<Definition, Other>>
>;

/**
 * CandidatesContaining<Definition, Candidates>
 * --------------------------------------------
 * Those of the candidates whose definition contains `Definition`.
 *
 * 1. The candidates are looked at one by one:
 *    `Candidates extends AnyBucketCandidate ? … : never` is evaluated once
 *    per member of the union.
 * 2. A candidate is kept when `IsContainedIn<Definition, its definition>`
 *    is `true`, and dropped (`never`) otherwise.
 * 3. The result is again a union of candidates, or `never` when none
 *    contains `Definition`.
 * 4. A candidate never contains its own definition (`IsContainedIn` is
 *    `false` for equal definitions), so passing the whole union, the
 *    candidate itself included, is safe.
 *
 * Type parameters:
 * - `Definition`: the definition that is asked about.
 * - `Candidates`: the candidates of one bucket, as a union.
 *
 * @example
 * // CandidatesContaining<{}, Without | With>  -> With
 * //   `With` has `comments` on top of the empty definition
 * // CandidatesContaining<{ comments: (typeof base)[] }, Without | With>
 * //   -> never: no candidate has more than that
 */
type CandidatesContaining<Definition, Candidates> =
  Candidates extends AnyBucketCandidate
    ? If<IsContainedIn<Definition, Candidates['definition']>, Candidates, never>
    : never;

/**
 * HasMember<Union>
 * ----------------
 * `true` when the union has at least one member, `false` when it is
 * `never`.
 *
 * 1. `never` is the union with no members. `IsNever` (type-fest) detects
 *    it without the pitfall of a plain `Union extends never`, which
 *    evaluates to `never` itself for an empty union.
 * 2. `Not` turns "is empty" into "has a member", so that the callers read
 *    as a positive question.
 *
 * @example
 * // HasMember<With>             -> true
 * // HasMember<Without | With>   -> true
 * // HasMember<never>            -> false
 */
type HasMember<Union> = Not<IsNever<Union>>;

/**
 * IsContainedInAnother<Definition, Candidates>
 * --------------------------------------------
 * `true` when at least one of the candidates has a definition that
 * contains `Definition`.
 *
 * 1. `CandidatesContaining` collects the candidates that contain
 *    `Definition`.
 * 2. `HasMember` asks whether that collection is empty.
 * 3. `true` means: the bucket has a candidate with more relations, so the
 *    one with `Definition` must not type the bucket.
 *
 * Type parameters:
 * - `Definition`: the definition of the candidate that is being judged.
 * - `Candidates`: all candidates of the same bucket, that one included.
 *
 * @example
 * // IsContainedInAnother<{}, Without | With>  -> true
 * //   `With` contains the empty definition
 * // IsContainedInAnother<{ comments: (typeof base)[] }, Without | With>
 * //   -> false: nothing contains it
 * // IsContainedInAnother<{}, Without>  -> false
 * //   a single candidate is never contained in another
 */
type IsContainedInAnother<Definition, Candidates> = HasMember<
  CandidatesContaining<Definition, Candidates>
>;

/**
 * RemainingCandidates<Candidates>
 * -------------------------------
 * The candidates whose definition is not contained in another
 * candidate's.
 *
 * 1. The candidates are looked at one by one; each is dropped when
 *    `IsContainedInAnother` is `true` for its definition, and kept
 *    otherwise.
 * 2. Usual outcome: one candidate is left, the one with all relations.
 * 3. Candidates where neither contains the other are all left. That is two
 *    schema objects for one bucket with different relations; the types
 *    have no reason to prefer one.
 * 4. A bucket with a single candidate keeps it: the common case, a schema
 *    that was never extended, is not affected.
 *
 * Type parameters:
 * - `Candidates`: the candidates of one bucket, as a union. This is the
 *   parameter that is taken apart member by member.
 * - `All`: the same union again, left whole, so that each candidate can be
 *   compared with all of them. It has a default and is not passed by the
 *   caller.
 *
 * @example
 * // RemainingCandidates<Without | With>  -> With
 * // RemainingCandidates<Without>         -> Without
 * // RemainingCandidates<
 * //   | BucketCandidate<{ author: … }, A>
 * //   | BucketCandidate<{ comments: … }, B>
 * // >  -> both: neither contains the other
 */
type RemainingCandidates<Candidates, All = Candidates> =
  Candidates extends AnyBucketCandidate
    ? If<IsContainedInAnother<Candidates['definition'], All>, never, Candidates>
    : never;

/**
 * ResolveCandidates<Candidates>
 * -----------------------------
 * The entities of one bucket: those of the remaining candidates.
 *
 * 1. `RemainingCandidates` leaves out every candidate that another one
 *    contains.
 * 2. `['entities']` reads the entities of what is left. From here on the
 *    definition is no longer needed; the result is a plain dictionary.
 * 3. Several remaining candidates give a union of their dictionaries, as
 *    `MergeBuckets` would join them.
 *
 * @example
 * // ResolveCandidates<Without | With>
 * //   -> Dictionary<{ id: string; body: string; comments?: string[] }>
 * //   `comments` is typed as ids, not as `string[] | Comment[]`
 * // ResolveCandidates<Without>
 * //   -> Dictionary<{ id: string; body: string; comments?: Comment[] }>
 */
type ResolveCandidates<Candidates> =
  RemainingCandidates<Candidates>['entities'];

/**
 * MergeBucketCandidates<Union>
 * ----------------------------
 * `MergeBuckets` for bucket candidates: one object with a property per
 * bucket, each resolved to its entities.
 *
 * 1. `BucketKeyOf<Union>` lists the bucket names that occur in the union.
 * 2. `BucketValueOf<Union, Name>` collects the candidates of one bucket.
 * 3. `ResolveCandidates` turns them into the entities of that bucket.
 * 4. This is the one place where a candidate is left out. It is done here
 *    and not in the walk, because the walk is recursive: a filter inside
 *    it exceeds the compiler's depth limit in generic code.
 *
 * @example
 * // MergeBucketCandidates<
 * //   | Record<'comments', Without>
 * //   | Record<'comments', With>
 * //   | Record<'users', BucketCandidate<{}, Dictionary<User>>>
 * // >
 * // -> {
 * //      comments: Dictionary<{ id: string; body: string;
 * //                             comments?: string[] }>;
 * //      users: Dictionary<User>;
 * //    }
 */
type MergeBucketCandidates<Union> = {
  [Name in BucketKeyOf<Union>]: ResolveCandidates<
    BucketValueOf<Union, Name>
  >;
};

/**
 * RelatedBucketsOf<S>
 * -------------------
 * The single-bucket records of every entity schema that `S` refers to.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: a union with one record per related entity schema, or `never` if
 *   `S` has no relations
 *
 * Step-by-step:
 * 1) Relations phase:
 *    `S['definition']`
 *    - The relations of `S`: an object schema, field name to schema.
 *
 * 2) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the whole engine again on that object schema. This is where the
 *      walk goes one level deeper.
 *
 * Example, with `postEntity` from `OwnBucketOf`:
 * ```ts
 * // S['definition']:
 * //   { author: typeof userEntity; comments: (typeof commentEntity)[] }
 *
 * type Result = RelatedBucketsOf<typeof postEntity>;
 * // Result:
 * //   | Record<'users', Dictionary<{ id: string; name: string }>>
 * //   | Record<'comments', Dictionary<{ id: string; body: string }>>
 * ```
 *
 * Example outcomes:
 * - `RelatedBucketsOf<typeof userEntity>` -> `never` (no relations)
 */
type RelatedBucketsOf<S extends EntitySchemaShape> = NormalizedEntitiesUnion<
  S['definition']
>;

/**
 * HandleEntity<S>
 * ---------------
 * 1. Entity Handler: everything an entity schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, an entity schema (anything else gives `never`)
 * - Result: the schema's own bucket, plus the buckets of everything it
 *   refers to, as a union of single-bucket records
 *
 * Generic Composition:
 * 1) `OwnBucketOf<S>`: the bucket of this schema.
 * 2) `RelatedBucketsOf<S>`: the buckets reached through its relations.
 *
 * Example, with `postEntity` from `OwnBucketOf`:
 * ```ts
 * type Result = HandleEntity<typeof postEntity>;
 * // Result:
 * //   | Record<'posts', BucketCandidate<...>>      // OwnBucketOf
 * //   | Record<'users', BucketCandidate<...>>      // RelatedBucketsOf
 * //   | Record<'comments', BucketCandidate<...>>   // RelatedBucketsOf
 * ```
 *
 * Note:
 * - `MergeBucketCandidates` later turns this union into one object:
 *   `{ posts: ...; users: ...; comments: ... }`.
 */
type HandleEntity<S> = S extends EntitySchemaShape
  ? OwnBucketOf<S> | RelatedBucketsOf<S>
  : never;

/**
 * HandleArray<S>
 * --------------
 * 2. Array Handler: what a list schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, a list schema (anything else gives `never`)
 * - Result: the buckets of the list's element schema
 *
 * Step-by-step:
 * 1) Element phase:
 *    `IterableElement<S>` (type-fest)
 *    - The schema of ONE element of the list.
 *
 * 2) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the engine on that element schema.
 *
 * A list schema adds no bucket of its own. `[postEntity]` only says "a list of
 * posts"; the buckets are those of `postEntity`.
 *
 * Example outcomes:
 * - `HandleArray<(typeof postEntity)[]>` -> the same records as
 *   `HandleEntity<typeof postEntity>`
 * - `HandleArray<[]>` -> `never` (a list schema without an element schema)
 * - `HandleArray<typeof postEntity>` -> `never` (not a list)
 *
 * Note:
 * - `UnknownArray` (type-fest) is `readonly unknown[]`: "a list of anything",
 *   which also covers readonly tuples (`as const`).
 */
type HandleArray<S> = S extends UnknownArray
  ? NormalizedEntitiesUnion<IterableElement<S>>
  : never;

/**
 * HandleObject<S>
 * ---------------
 * 3. Object Handler: what a plain object schema contributes to the buckets.
 *
 * Contract:
 * - Input: `S`, a plain object schema (anything else gives `never`)
 * - Result: the buckets of all its field schemas
 *
 * Step-by-step:
 * 1) Values phase:
 *    `ValueOf<S>` (type-fest)
 *    - The schemas of all fields, as one union.
 *
 * 2) Optional phase:
 *    `NonNullable<...>`
 *    - An optional field adds `undefined` to that union. It is removed.
 *
 * 3) Walk phase:
 *    `NormalizedEntitiesUnion<...>`
 *    - Runs the engine on that union. `ProcessSchema` takes the union apart,
 *      so each field schema is handled on its own.
 *
 * Example:
 * ```ts
 * type S = {
 *   feed: (typeof postEntity)[];
 *   me: typeof userEntity;
 *   maybe?: typeof userEntity;
 * };
 *
 * // 1) Values:   (typeof postEntity)[] | typeof userEntity | undefined
 * // 2) Optional: (typeof postEntity)[] | typeof userEntity
 * // 3) Walk:     the records of `posts` and of everything a post refers to,
 * //              and the record of `users`
 * ```
 *
 * Why an entity schema and a list are ruled out first:
 * - The router computes this handler for EVERY schema, also for an entity
 *   schema (see `RouteSchema`).
 * - An entity schema is an object too. Without the first check, this handler
 *   would walk the members of the class as if they were fields of a schema.
 * - It is the same two-step test `IsObject` uses (see `EntityOrListSchema`).
 *
 * Why an open field list is skipped:
 * - `string extends keyof S` is true for an object schema that is only known
 *   as "some fields" (`ObjectSchemaNode` itself, or a `Record<string, ...>`).
 *   It has no finite list of fields to walk, so it contributes no buckets.
 *
 * Example outcomes:
 * - `HandleObject<{}>` -> `never` (no fields, so no buckets)
 * - `HandleObject<typeof postEntity>` -> `never` (not a plain object schema)
 * - `HandleObject<ObjectSchemaNode>` -> `never` (an open field list)
 */
type HandleObject<S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? string extends keyof S
      ? never
      : NormalizedEntitiesUnion<NonNullable<ValueOf<S>>>
    : never;

// ============================================================================
// LAYER 4: Matcher (Sequential Resolution)
// ============================================================================

/**
 * RouteSchema<S, OnEntity, OnArray, OnObject>
 * -------------------------------------------
 * Picks ONE of three ready-made results, depending on the kind of `S`.
 *
 * Contract:
 * - Input: `S`, a single schema, and one result per kind of schema
 * - Result: `OnEntity`, `OnArray` or `OnObject`; `never` if `S` is none of
 *   the three kinds
 *
 * Step-by-step:
 * 1) `If<IsEntity<S>, OnEntity, ...>`
 *    - `S` is an entity schema -> `OnEntity`. Otherwise go on.
 *
 * 2) `If<IsArray<S>, OnArray, ...>`
 *    - `S` is a list schema -> `OnArray`. Otherwise go on.
 *
 * 3) `If<IsObject<S>, OnObject, never>`
 *    - `S` is a plain object schema -> `OnObject`. Otherwise `never`.
 *
 * Example outcomes:
 * - `RouteSchema<typeof postEntity, 'entity', 'list', 'object'>` -> `'entity'`
 * - `RouteSchema<(typeof postEntity)[], 'entity', 'list', 'object'>`
 *   -> `'list'`
 * - `RouteSchema<{ feed: (typeof postEntity)[] }, 'entity', 'list', 'object'>`
 *   -> `'object'`
 * - `RouteSchema<string, 'entity', 'list', 'object'>` -> `never`
 * - `RouteSchema<typeof postEntity | (typeof postEntity)[], ...>` -> `never`
 *   (a union is none of the three kinds; see `ProcessSchema`)
 *
 * The router only CHOOSES. It does not compute:
 * - The three results are passed in as arguments, so the compiler works out
 *   all three for every schema before the router picks one.
 * - That is why every handler answers `never` for a schema that is not its
 *   kind, and why a handler must never walk a schema of another kind.
 *
 * Why this order:
 * - For a real schema at most one detector says `true`, so the order does not
 *   matter. It decides only for a hand-written type that fits two kinds, for
 *   example `{ key: 'x'; definition: {} }`, which is taken as an entity.
 *
 * The same router is used three times, each time with its own handlers:
 * for the buckets (`MatchSchema`, below), for the normalized result
 * (`types.result.ts`) and for the input type (`types.input.ts`).
 */
// prettier-ignore
export type RouteSchema<S, OnEntity, OnArray, OnObject> = 
  If<IsEntity<S>, OnEntity,
  If<IsArray<S>,  OnArray,
  If<IsObject<S>, OnObject,
  never>>>;

/**
 * MatchSchema<S>
 * --------------
 * The buckets ONE schema contributes, whatever its kind.
 *
 * Contract:
 * - Input: `S`, a single schema
 * - Result: a union of single-bucket records
 *
 * Generic Composition:
 * 1) `HandleEntity<S>`, `HandleArray<S>`, `HandleObject<S>`: one result per
 *    kind. Two of the three are `never`, because `S` is of one kind only.
 * 2) `RouteSchema`: returns the result that belongs to the kind of `S`.
 *
 * Example outcomes:
 * - `MatchSchema<typeof postEntity>` -> the records of `posts`, `users` and
 *   `comments` (from `HandleEntity`)
 * - `MatchSchema<(typeof postEntity)[]>` -> the same records (from
 *   `HandleArray`)
 */
type MatchSchema<S> = RouteSchema<
  S,
  HandleEntity<S>,
  HandleArray<S>,
  HandleObject<S>
>;

/**
 * ResolveSchema<S>
 * ----------------
 * Route ONE schema: skip a self-reference, send everything else through the
 * Matcher.
 *
 * Contract:
 * - Input: `S`, a single schema (not a union; `ProcessSchema` splits unions
 *   before it calls this type)
 * - Result: the single-bucket records `S` leads to, or `never` for a
 *   self-reference
 *
 * Step-by-step:
 * 1) Skip phase:
 *    `SkipSelfReference<S>`
 *    - A schema carrying the circular mark becomes `never`.
 *    - Every other schema is handed on unchanged.
 *
 * 2) Route phase:
 *    `MatchSchema<...>`
 *    - A schema goes to the handler for its kind (entity, array, object).
 *    - `never` has nothing to route: `MatchSchema<never>` is `never`, and the
 *      definition of the skipped schema is not walked.
 *
 * Edge case — self-reference built with `define`:
 * - A schema refers to itself through `define(self => ...)`. Inside that
 *   callback, `self` is the schema as it was BEFORE this `define` call, plus
 *   the circular mark (`this & CircularMark`).
 * - That marked copy is outdated: its definition does not yet contain the
 *   relation that is being defined.
 * - Routing it would add a second, wrong shape for the same bucket, one in
 *   which the self-relation is still nested objects instead of ids.
 * - So a marked schema is skipped: `SkipSelfReference<S>` is `never`, and so
 *   is the result. The bucket is not lost; it comes from the unmarked schema.
 *
 * Example:
 * ```ts
 * type Comment = { id: string; body: string; replies?: Comment[] };
 *
 * const commentEntity = schema<Comment>()
 *   .entity('comments', {})
 *   .define(self => ({ replies: [self] }));
 *
 * // The definition of `commentEntity`:
 * //   { replies: (EntitySchema<Comment, 'comments', {}> & CircularMark)[] }
 * // The marked copy still has the definition `{}`: it knows no `replies`.
 *
 * // With the skip:
 * //   comments: Dictionary<{ id: string; body: string; replies?: string[] }>
 *
 * // Without the skip, the marked copy contributes a second shape:
 * //   comments:
 * //     | Dictionary<{ id: string; body: string; replies?: string[] }>
 * //     | Dictionary<{ id: string; body: string; replies?: Comment[] }>
 * ```
 *
 * Edge case — a schema type that contains ITSELF:
 * - `define()` does not produce such a type, but one can be written by hand:
 *     interface CommentSchema extends EntitySchema<
 *       Comment, 'comments', { replies: (CommentSchema & CircularMark)[] }
 *     > {}
 * - Without the skip, such a type would be walked forever (TS2589,
 *   "excessively deep"). The mark ends the walk: the marked schema becomes
 *   `never` before it reaches the Matcher.
 * - Result: `comments: Dictionary<{ ...; replies?: string[] }>`.
 *
 * Note:
 * - Use it through `ProcessSchema`. Given a union directly, the Layer 2
 *   detectors would judge that union as a whole (see `ProcessSchema`).
 */
type ResolveSchema<S> = MatchSchema<SkipSelfReference<S>>;

/**
 * ProcessSchema<S>
 * ----------------
 * Route a schema through the Matcher, across a schema type `S`.
 *
 * Non-union vs union behavior:
 * - If `S` is a single schema (non-union), no special distribution is needed:
 *   this evaluates once as `ResolveSchema<S>`.
 * - If `S` is a union of variants (`A | B | ...`), distribution is required so
 *   each variant is evaluated independently and the results are re-unioned:
 *   `ResolveSchema<A> | ResolveSchema<B> | ...`.
 *
 * Why distribution matters for unions:
 * - The fields of an entity definition arrive here as ONE union. For
 *   `{ author: userEntity, tags: [tagEntity] }` that union is
 *   `EntitySchema<User> | EntitySchema<Tag>[]`.
 * - Different variants need different handlers (entity, array, object).
 * - The Layer 2 detectors are tuple-wrapped and judge a union as a whole: it
 *   is not an entity, not an array and not an object, so the Matcher answers
 *   `never` and the `users` and `tags` buckets are lost.
 * - The schema must be routed per variant and then re-unioned.
 *
 * Example:
 * ```ts
 * type FieldSchemas = EntitySchema<User> | EntitySchema<Tag>[];
 *
 * type Result = ProcessSchema<FieldSchemas>;
 * // Result:
 * //   | Record<'users', BucketCandidate<...>>   // from EntitySchema<User>
 * //   | Record<'tags', BucketCandidate<...>>    // from EntitySchema<Tag>[]
 * ```
 *
 * Distributive conditional (TypeScript pattern):
 * - `S extends unknown ? ... : never` is the pattern explained in full at
 *   `KeysOfUnion` in `utils/type-utils` (Trigger, Effect, Why `unknown`).
 *
 * Note:
 * - `NormalizedResult` and `ExtractInputType` distribute in the same way.
 */
type ProcessSchema<S> =
  // Union distribution: evaluated once per union member.
  S extends unknown
    ? // Route this one schema.
      ResolveSchema<S>
    : never;

// ============================================================================
// LAYER 5: Public API
// ============================================================================

/**
 * NormalizedEntitiesUnion<S>
 * --------------------------
 * The entry point of the walk: every bucket a schema reaches, as a union of
 * single-bucket records.
 *
 * It is also what the handlers call to go one level deeper, so this is the
 * type the walk keeps coming back to.
 *
 * The result is NOT a single combined type but a union of many single-bucket
 * records, each holding one `BucketCandidate`. For instance, for
 * `NormalizedEntitiesUnion<[typeof postEntity]>` we get:
 *
 *   { posts: BucketCandidate<...> }
 *   |
 *   { users: BucketCandidate<...> }
 *   |
 *   { comments: BucketCandidate<...> }
 *
 * `NormalizedEntities` later merges those into one object that contains every
 * entity bucket side by side.
 *
 * Some schema:
 * - A schema that is only known as `SchemaNode` names no buckets: `never`.
 *   The check comes first and is a plain conditional, so the walk is not
 *   started for it (see `IsWideSchema` in `./types.common`).
 *
 * Note:
 * - There is no `S extends ...` constraint. `S` may be anything; a type that
 *   is not a schema simply yields `never`.
 */
export type NormalizedEntitiesUnion<S> =
  IsWideSchema<S> extends true ? never : ProcessSchema<S>;

/**
 * NormalizedEntities<S>
 * ---------------------
 * Produces a single consolidated entity dictionary from a union of
 * possible dictionaries.
 *
 * In simpler terms: during normalization, each part of the schema can
 * contribute its own "bucket" of entities. By the end, we want a combined
 * structure, e.g. for two posts by two users, one of them with a comment:
 *
 *   {
 *     users: {
 *       'u1': { id: 'u1', name: 'Jane' },
 *       'u2': { id: 'u2', name: 'Bob' }
 *     },
 *     comments: {
 *       'c1': { id: 'c1', body: 'Nice post' }
 *     },
 *     posts: {
 *       'p1': {
 *         id: 'p1', title: 'My Great Post', author: 'u1', comments: ['c1']
 *       },
 *       'p2': { id: 'p2', title: 'Second Post', author: 'u2', comments: [] }
 *     }
 *   }
 *
 * - `NormalizedEntitiesUnion<S>`: Walks the schema and yields one
 *   single-bucket record per entity schema it reaches:
 *   `{ users: Candidate } | { posts: Candidate }` (see `BucketCandidate`).
 * - `MergeBucketCandidates`: Turns that union into one clean, readable object
 *   `{ users: Dict, posts: Dict }`. Where a bucket was reached with two
 *   definitions, as happens after a `define`, the one that contains the
 *   other is used.
 *
 * Some schema:
 * - For a schema that is only known as `SchemaNode` the buckets are not known
 *   statically. The result is `Entities`: some buckets of some objects.
 *
 * The bound (`extends infer Buckets extends Entities`):
 * 1. Whatever the buckets work out to, they are `Entities`: buckets of
 *    objects. The type states that itself.
 * 2. It matters where `S` is a type parameter, in code that is generic over
 *    a schema. There the buckets cannot be worked out, and the compiler
 *    takes the stated bound when they are handed on as `Entities`.
 * 3. Without the bound it looks into the type for every possible schema,
 *    level after level, and gives up (TS2321, excessive stack depth).
 * 4. For a known schema the result is the same with and without the bound.
 *
 * Example outcomes:
 * - `NormalizedEntities<[typeof postEntity]>` ->
 *   `{ posts: ...; users: ...; comments: ... }`
 * - `NormalizedEntities<SchemaNode>` -> `Entities`
 * - `NormalizedEntities<{}>` -> `{}` (a schema that reaches no entity)
 *
 * @example
 * // Generic over a schema: compiles because of the bound.
 * const handOn = <S extends SchemaNode>(
 *   buckets: NormalizedEntities<S>
 * ): Entities => buckets;
 */
export type NormalizedEntities<S> =
  IsWideSchema<S> extends true
    ? Entities
    : MergeBucketCandidates<
          NormalizedEntitiesUnion<S>
        > extends infer Buckets extends Entities
      ? Buckets
      : never;
