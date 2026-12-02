// ============================================================================
// RELATION PATHS
// ============================================================================
//
// Which fields of an entity a schema declares as LIST relations, as dotted
// paths. The schema-bound adapters use it to say which relation paths a
// bucket has:
//
//   bound.graph.query.bucket('posts').relationIdList('p1', 'comments');
//   //                                                     ^ only 'comments'
//
// This is the type-level twin of `createRelationResolver` in the adapter,
// which reads the same information from the schema at runtime.
//
// There are two questions, and two parts in this file:
//
//   ListRelationPath            the paths inside ONE entity's definition
//   ListRelationPathsByBucket   those paths for EVERY bucket a schema reaches
//
// Both use the router from `types.atomic.ts` (`RouteSchema`), each with three
// results of its own.
//
// The examples in this file all use these types:
//
//   type Post = {
//     id: string;
//     author: User;
//     comments: Comment[];
//     meta: { reviewers: User[]; owner: User };
//   };
//
//   const postEntity = schema<Post>().entity('posts', {
//     author: userEntity,
//     comments: [commentEntity],
//     meta: { reviewers: [userEntity], owner: userEntity }
//   });
// ============================================================================

import { IterableElement, UnknownArray, ValueOf } from 'type-fest';
import {
  EntityOrListSchema,
  RouteSchema,
  SkipSelfReference
} from './types.atomic';
import type { MergeBuckets } from './types.buckets';
import type { IsWideSchema } from './types.common';
import type { EntitySchemaShape } from './types.shape';
import type { PlanKind, SlotKind } from '../schema-plan';
import type { TreeFields } from '../../utils/type-utils';

// ============================================================================
// PART 1: the paths inside ONE definition
// ============================================================================

/**
 * PathHandleArray<FieldSchema, Path>
 * ----------------------------------
 * 2. Array Handler: a field whose schema is a list.
 *
 * Contract:
 * - Input: `FieldSchema`, the schema of one field, and `Path`, the dotted
 *   path of that field
 * - Result: `Path` if the field is a list OF ENTITIES, otherwise `never`
 *
 * Step-by-step:
 * 1) Element phase:
 *    `FieldSchema extends readonly (infer Element)[]`
 *    - The schema of ONE element of the list.
 *
 * 2) Entity phase:
 *    `Element extends EntitySchemaShape ? Path : never`
 *    - A list of entities is a list relation: its path counts.
 *    - A list of anything else is not.
 *
 * Example outcomes:
 * - `PathHandleArray<(typeof commentEntity)[], 'comments'>` -> `'comments'`
 * - `PathHandleArray<{ product: typeof productEntity }[], 'items'>` -> `never`
 *   (a list of plain objects has no path per element)
 * - `PathHandleArray<typeof userEntity, 'author'>` -> `never` (not a list)
 */
type PathHandleArray<
  FieldSchema,
  Path extends string
> = FieldSchema extends readonly (infer Element)[]
  ? Element extends EntitySchemaShape
    ? Path
    : never
  : never;

/**
 * PathHandleObject<FieldSchema, Path>
 * -----------------------------------
 * 3. Object Handler: a field whose schema is a plain object schema.
 *
 * Contract:
 * - Input: `FieldSchema`, the schema of one field, and `Path`, the dotted
 *   path of that field
 * - Result: the paths found inside that object, each prefixed with `Path.`
 *
 * How it decides:
 * - The object is entered: its fields are looked at the same way, with the
 *   prefix extended by `Path` and a dot.
 * - An entity schema and a list are ruled out first (see
 *   `EntityOrListSchema`), because the router computes this handler for
 *   every field schema.
 *
 * Example outcomes:
 * - `PathHandleObject<{ reviewers: (typeof userEntity)[]; owner: typeof
 *   userEntity }, 'meta'>` -> `'meta.reviewers'`
 * - `PathHandleObject<(typeof commentEntity)[], 'comments'>` -> `never`
 */
type PathHandleObject<
  FieldSchema,
  Path extends string
> = FieldSchema extends EntityOrListSchema
  ? never
  : FieldSchema extends object
    ? ListRelationPath<FieldSchema, `${Path}.`>
    : never;

/**
 * PathOfField<FieldSchema, Path>
 * ------------------------------
 * The list relation paths ONE field of a definition contributes.
 *
 * Contract:
 * - Input: `FieldSchema`, the schema of one field, and `Path`, the dotted
 *   path of that field
 * - Result: the path, the paths below it, or `never`
 *
 * Step-by-step:
 * 1) Union distribution:
 *    `FieldSchema extends unknown ? ... : never`
 *    - Evaluates each schema variant independently (see `KeysOfUnion` in
 *      `utils/type-utils` for the pattern).
 *
 * 2) Route phase:
 *    `RouteSchema<FieldSchema, never, ..., ...>`
 *    - An entity schema: `never`. A single entity (`author`) is a relation,
 *      but not a LIST relation.
 *    - A list schema: `PathHandleArray`.
 *    - A plain object schema: `PathHandleObject`.
 *
 * Example outcomes:
 * - `PathOfField<typeof userEntity, 'author'>` -> `never`
 * - `PathOfField<(typeof commentEntity)[], 'comments'>` -> `'comments'`
 * - `PathOfField<{ reviewers: (typeof userEntity)[] }, 'meta'>` ->
 *   `'meta.reviewers'`
 */
type PathOfField<FieldSchema, Path extends string> =
  // Union distribution: evaluated once per union member.
  FieldSchema extends unknown
    ? RouteSchema<
        FieldSchema,
        never,
        PathHandleArray<FieldSchema, Path>,
        PathHandleObject<FieldSchema, Path>
      >
    : never;

/**
 * ListRelationPath<Definition, Prefix>
 * ------------------------------------
 * Dotted paths of the LIST relations a definition declares.
 *
 * Contract:
 * - Input: `Definition`, the definition of an entity schema (or a plain
 *   object schema inside one), and `Prefix`, the path leading to it (empty
 *   at the top)
 * - Result: a union of dotted paths
 *
 * Step-by-step:
 * 1) Open-field phase:
 *    `string extends keyof Definition ? string : ...`
 *    - A definition that is only known as "some fields" has no finite list
 *      of fields. Any path may be one: `string`.
 *
 * 2) Map phase:
 *    `{ [K in keyof Definition & string]: PathOfField<...> }`
 *    - One property per field, holding the paths that field contributes.
 *    - `NonNullable` removes the `undefined` an optional field adds.
 *
 * 3) Values phase:
 *    `...[keyof Definition & string]`
 *    - Collapses that mapping to the union of its values.
 *
 * Example:
 * ```ts
 * type Result = ListRelationPath<(typeof postEntity)['definition']>;
 *
 * // 2) Map:
 * //   {
 * //     author: never;              // a single entity, not a list
 * //     comments: 'comments';       // a list of entities
 * //     meta: 'meta.reviewers';     // found inside the object
 * //   }
 * // 3) Values:
 * //   'comments' | 'meta.reviewers'
 * ```
 *
 * Example outcomes:
 * - `ListRelationPath<{}>` -> `never` (no relations)
 * - `ListRelationPath<{ items: { product: typeof productEntity }[] }>` ->
 *   `never` (a list of plain objects)
 * - `ListRelationPath<ObjectSchemaNode>` -> `string` (an open field list)
 */
export type ListRelationPath<
  Definition,
  Prefix extends string = ''
> = string extends keyof Definition
  ? string
  : {
      [K in keyof Definition & string]: PathOfField<
        NonNullable<Definition[K]>,
        `${Prefix}${K}`
      >;
    }[keyof Definition & string];

// ============================================================================
// PART 2: the paths of EVERY bucket a schema reaches
// ============================================================================

/**
 * OwnPathsOf<S>
 * -------------
 * The single-bucket record of ONE entity schema: its bucket name, mapped to
 * the list relation paths of its entities.
 *
 * Example outcomes:
 * - `OwnPathsOf<typeof postEntity>` ->
 *   `Record<'posts', 'comments' | 'meta.reviewers'>`
 * - `OwnPathsOf<typeof userEntity>` -> `Record<'users', never>` (an entity
 *   without list relations)
 */
type OwnPathsOf<S extends EntitySchemaShape> = Record<
  S['key'],
  ListRelationPath<S['definition']>
>;

/**
 * RelationHandleEntity<S>
 * -----------------------
 * 1. Entity Handler: what an entity schema contributes.
 *
 * Contract:
 * - Input: `S`, an entity schema (anything else gives `never`)
 * - Result: a single-bucket record with the schema's own paths, plus the
 *   records of everything it refers to
 *
 * Generic Composition:
 * 1) `OwnPathsOf<S>`: the paths of this entity, under its bucket name.
 * 2) `ListRelationPathsUnion<S['definition']>`: the same for every entity
 *    schema reached through its relations.
 *
 * Example outcomes:
 * - `RelationHandleEntity<typeof postEntity>` ->
 *   `Record<'posts', 'comments' | 'meta.reviewers'>
 *   | Record<'users', never> | Record<'comments', never>`
 */
type RelationHandleEntity<S> = S extends EntitySchemaShape
  ? OwnPathsOf<S> | ListRelationPathsUnion<S['definition']>
  : never;

/**
 * RelationHandleArray<S>
 * ----------------------
 * 2. Array Handler: a list schema contributes what its element schema does.
 *
 * Example outcomes:
 * - `RelationHandleArray<(typeof postEntity)[]>` -> the same records as
 *   `RelationHandleEntity<typeof postEntity>`
 */
type RelationHandleArray<S> = S extends UnknownArray
  ? ListRelationPathsUnion<IterableElement<S>>
  : never;

/**
 * RelationHandleObject<S>
 * -----------------------
 * 3. Object Handler: a plain object schema contributes what its field
 * schemas do.
 *
 * How it decides:
 * - An entity schema and a list are ruled out first (see
 *   `EntityOrListSchema`).
 * - An object schema with an open field list (`string extends keyof S`) has
 *   no finite list of fields to walk: `never`.
 * - Otherwise the field schemas are walked, without the `undefined` an
 *   optional field adds.
 *
 * Example outcomes:
 * - `RelationHandleObject<{ feed: (typeof postEntity)[] }>` -> the same
 *   records as `RelationHandleEntity<typeof postEntity>`
 */
type RelationHandleObject<S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? string extends keyof S
      ? never
      : ListRelationPathsUnion<NonNullable<ValueOf<S>>>
    : never;

/**
 * MatchRelationPaths<S>
 * ---------------------
 * The records ONE schema contributes, whatever its kind: `RouteSchema` with
 * the three handlers above.
 */
type MatchRelationPaths<S> = RouteSchema<
  S,
  RelationHandleEntity<S>,
  RelationHandleArray<S>,
  RelationHandleObject<S>
>;

/**
 * ListRelationPathsUnion<S>
 * -------------------------
 * Walks a schema like `NormalizedEntitiesUnion` does, but collects, per
 * bucket, the list relation paths instead of the entity shape.
 *
 * Step-by-step:
 * 1) Some-schema phase:
 *    `IsWideSchema<S> extends true ? never : ...`
 *    - A schema that is only known as `SchemaNode` names no buckets.
 *
 * 2) Union distribution:
 *    `S extends unknown ? ... : never`
 *    - Evaluates each schema variant independently.
 *
 * 3) Skip phase:
 *    `SkipSelfReference<S>`
 *    - A self-reference becomes `never`. That ends the walk for a schema
 *      type that contains itself. For a `define(self => ...)` self-reference
 *      it changes nothing here: the outdated copy could only repeat paths
 *      that are already found.
 *
 * 4) Match phase:
 *    `MatchRelationPaths<...>`
 *    - The records this one schema contributes.
 */
type ListRelationPathsUnion<S> =
  IsWideSchema<S> extends true
    ? never
    : S extends unknown // Union distribution
      ? MatchRelationPaths<SkipSelfReference<S>>
      : never;

/**
 * ListRelationPathsByBucket<S>
 * ----------------------------
 * For every bucket a schema reaches: the list relation paths of its
 * entities.
 *
 * Contract:
 * - Input: `S`, a schema
 * - Result: one object, bucket name to the union of that bucket's paths
 *
 * Step-by-step:
 * 1) Some-schema phase:
 *    `IsWideSchema<S> extends true ? Record<string, string> : ...`
 *    - For a schema that is only known as `SchemaNode` nothing is known
 *      statically, so every bucket may have any path.
 *
 * 2) Walk phase:
 *    `ListRelationPathsUnion<S>`
 *    - One single-bucket record per entity schema the walk reaches.
 *
 * 3) Merge phase:
 *    `MergeBuckets<...>`
 *    - Turns that union into one object (see `./types.buckets`).
 *
 * Example outcomes:
 * - `ListRelationPathsByBucket<[typeof postEntity]>` ->
 *   `{ posts: 'comments' | 'meta.reviewers'; users: never; comments: never }`
 * - `ListRelationPathsByBucket<{}>` -> `{}` (a schema that reaches no entity)
 * - `ListRelationPathsByBucket<SchemaNode>` -> `Record<string, string>`
 *
 * Note:
 * - A bucket without list relations has the path type `never`: there is no
 *   path to pass.
 */
export type ListRelationPathsByBucket<S> =
  IsWideSchema<S> extends true
    ? Record<string, string>
    : MergeBuckets<ListRelationPathsUnion<S>>;

// ============================================================================
// RELATION LINKS: every relation of an entity, with where it leads
// ============================================================================
//
// The list relation paths above answer one question: which fields are lists
// of entities. The relation links answer two, for every relation, single
// ones included: whether it holds one entity or a list, and which bucket it
// leads to.
//
// They are kept as a tree, in the shape of the definition: a relation
// stands at the field it was declared at, inside the lists and the plain
// objects that lead to it. The way to a relation is not written down, so
// nothing has to take a way apart.
//
// The tree is a `Tree<RelationLink>` (`Tree` in `utils/type-utils`), and
// the tree of a whole definition is a `TreeFields<RelationLink>`. It has
// no name of its own here: a relation is the link alone, and the tree only
// says where a link stands.
//
// 1. Where an entity schema stands, or a list of entities, the tree has a
//    leaf: a `RelationLink`.
// 2. Where a list of anything else stands, it has a list: the node of the
//    element, which every element of the list is looked at by.
// 3. Where a plain object schema stands, it has an object: a node for
//    every field the schema names. A field the schema does not name is not
//    in it: it leads to no relation.
// 4. A leaf cannot be taken for an object of nodes: its fields hold
//    names, and a node is never a name.
//
// Example:
//   { author: userEntity, comments: [commentEntity],
//     meta: { reviewers: [userEntity], owner: userEntity } }
//   ->
//   { author: RelationLink<'entity', 'users'>;
//     comments: RelationLink<'entityList', 'comments'>;
//     meta: { reviewers: RelationLink<'entityList', 'users'>;
//             owner: RelationLink<'entity', 'users'> } }
//
// The tree is the type-level twin of a plan's fields (`PlanNode` in
// `../schema-plan`), which the running code follows: a list where the plan
// has a list, an object where it has a plain object, a link where it has a
// relation, with the target named by its bucket.
// ============================================================================

/**
 * RelationLink<Kind, Target>
 * --------------------------
 * One relation of an entity, as the types know it. It is a leaf of the
 * tree that says where the relations of an entity stand
 * (`Tree<RelationLink>`).
 *
 * 1. `kind` says whether the relation holds one entity or a list of them.
 * 2. `target` is the bucket of the entities the relation holds.
 * 3. Where the relation stands is not part of it. That is said by the
 *    tree it is a leaf of.
 *
 * Type parameters:
 * - `Kind`: `'entity'` or `'entityList'`
 * - `Target`: the name of the bucket
 *
 * Example outcomes:
 * - `author: userEntity`       -> `{ kind: 'entity'; target: 'users' }`
 * - `comments: [commentEntity]`->
 *   `{ kind: 'entityList'; target: 'comments' }`
 */
export type RelationLink<
  Kind extends SlotKind = SlotKind,
  Target extends string = string
> = { kind: Kind; target: Target };

/**
 * LinkToEntity<FieldSchema, Kind>
 * -------------------------------
 * The link to one entity schema. The target is taken from the schema's
 * bucket name; the schema itself is not gone into, so a schema that points
 * back at itself needs no special care here.
 *
 * Type parameters:
 * - `FieldSchema`: the schema at one place
 * - `Kind`: the kind the link is given
 *
 * Example outcomes:
 * - `LinkToEntity<typeof userEntity, 'entity'>` ->
 *   `{ kind: 'entity'; target: 'users' }`
 * - `LinkToEntity<{ owner: typeof userEntity }, 'entity'>` -> `never`
 *   (no entity schema)
 */
type LinkToEntity<
  FieldSchema,
  Kind extends SlotKind
> = FieldSchema extends EntitySchemaShape
  ? RelationLink<Kind, FieldSchema['key']>
  : never;

/**
 * LinkHandleArray<FieldSchema>
 * ----------------------------
 * A list schema at one place.
 *
 * 1. `[entity]`: one link of the kind `entityList`.
 * 2. Any other element: the list is gone through element by element, so
 *    the tree has a list of the node of its element.
 *
 * Type parameters:
 * - `FieldSchema`: the schema at one place
 *
 * Example outcomes:
 * - `(typeof userEntity)[]` -> `{ kind: 'entityList'; target: 'users' }`
 * - `{ owner: typeof userEntity }[]` ->
 *   `{ owner: RelationLink<'entity', 'users'> }[]`
 * - `(typeof userEntity)[][]` -> `RelationLink<'entityList', 'users'>[]`
 */
type LinkHandleArray<FieldSchema> =
  FieldSchema extends readonly (infer Element)[]
    ? Element extends EntitySchemaShape
      ? LinkToEntity<Element, typeof PlanKind.ENTITY_LIST>
      : LinkOfField<NonNullable<Element>>[]
    : never;

/**
 * LinkHandleObject<FieldSchema>
 * -----------------------------
 * A plain object schema at one place: the tree of its own fields.
 *
 * Type parameters:
 * - `FieldSchema`: the schema at one place
 *
 * Example outcomes:
 * - `{ owner: typeof userEntity }` ->
 *   `{ owner: RelationLink<'entity', 'users'> }`
 * - `typeof userEntity` -> `never` (an entity schema)
 */
type LinkHandleObject<FieldSchema> = FieldSchema extends EntityOrListSchema
  ? never
  : FieldSchema extends object
    ? RelationLinksOf<FieldSchema>
    : never;

/**
 * LinkOfField<FieldSchema>
 * ------------------------
 * The node at one place of a definition, by the kind of schema that
 * stands there.
 *
 * Type parameters:
 * - `FieldSchema`: the schema at one place
 *
 * Example outcomes:
 * - `LinkOfField<typeof userEntity>` ->
 *   `{ kind: 'entity'; target: 'users' }`
 * - `LinkOfField<(typeof commentEntity)[]>` ->
 *   `{ kind: 'entityList'; target: 'comments' }`
 * - `LinkOfField<{ owner: typeof userEntity }>` ->
 *   `{ owner: RelationLink<'entity', 'users'> }`
 */
type LinkOfField<FieldSchema> = FieldSchema extends unknown
  ? RouteSchema<
      FieldSchema,
      LinkToEntity<FieldSchema, typeof PlanKind.ENTITY>,
      LinkHandleArray<FieldSchema>,
      LinkHandleObject<FieldSchema>
    >
  : never;

/**
 * RelationLinksOf<Definition>
 * ---------------------------
 * The relations of one definition, as a tree: a node for every field of
 * the definition.
 *
 * Contract:
 * - Input: `Definition`, the definition of an entity schema, or a plain
 *   object schema inside one
 * - Result: a `TreeFields<RelationLink>` with the fields of the
 *   definition; `{}` for a definition without relations; the widest tree
 *   for a definition that is not known
 *
 * Example outcomes:
 * - `RelationLinksOf<(typeof postEntity)['definition']>` ->
 *   `{ author: RelationLink<'entity', 'users'>;
 *   comments: RelationLink<'entityList', 'comments'>;
 *   meta: { reviewers: RelationLink<'entityList', 'users'>;
 *   owner: RelationLink<'entity', 'users'> } }`
 * - `RelationLinksOf<{}>` -> `{}`
 * - `RelationLinksOf<ObjectSchemaNode>` -> `TreeFields<RelationLink>`
 */
export type RelationLinksOf<Definition> = string extends keyof Definition
  ? TreeFields<RelationLink>
  : {
      [K in keyof Definition & string]: LinkOfField<NonNullable<Definition[K]>>;
    };

/**
 * OwnLinksOf<S>
 * -------------
 * The links of one entity schema, under its bucket name: a single-bucket
 * record, as the bucket walk produces them.
 */
type OwnLinksOf<S extends EntitySchemaShape> = Record<
  S['key'],
  RelationLinksOf<S['definition']>
>;

// The three handlers of the walk. They mirror the ones for the list
// relation paths above: an entity contributes its own record and whatever
// its definition reaches; a list and a plain object only lead further.
type LinksHandleEntity<S> = S extends EntitySchemaShape
  ? OwnLinksOf<S> | RelationLinksUnion<S['definition']>
  : never;

type LinksHandleArray<S> = S extends UnknownArray
  ? RelationLinksUnion<IterableElement<S>>
  : never;

type LinksHandleObject<S> = S extends EntityOrListSchema
  ? never
  : S extends object
    ? string extends keyof S
      ? never
      : RelationLinksUnion<NonNullable<ValueOf<S>>>
    : never;

type MatchRelationLinks<S> = RouteSchema<
  S,
  LinksHandleEntity<S>,
  LinksHandleArray<S>,
  LinksHandleObject<S>
>;

/**
 * RelationLinksUnion<S>
 * ---------------------
 * One single-bucket record per entity schema that `S` reaches. A schema
 * that is marked as pointing back at itself is not gone into again
 * (`SkipSelfReference`).
 */
type RelationLinksUnion<S> =
  IsWideSchema<S> extends true
    ? never
    : S extends unknown // Union distribution
      ? MatchRelationLinks<SkipSelfReference<S>>
      : never;

/**
 * RelationLinksByBucket<S>
 * ------------------------
 * For every bucket a schema reaches: the tree of the relations of its
 * entities.
 *
 * Each bucket has a tree, and all buckets together are the graph: the
 * buckets are its nodes, and every leaf is an edge to the bucket it names.
 * A leaf names its target and does not hold it, so the edges can form a
 * circle while each tree stays finite.
 *
 * Contract:
 * - Input: `S`, a schema
 * - Result: one object, bucket name to the tree of that bucket
 *   (`TreeFields<RelationLink>`)
 *
 * Step-by-step:
 * 1) Some-schema phase: a schema that is only known as `SchemaNode` says
 *    nothing statically, so every bucket may have any tree.
 * 2) Walk phase: `RelationLinksUnion<S>`, one single-bucket record per
 *    entity schema the walk reaches.
 * 3) Merge phase: `MergeBuckets<...>` turns that union into one object. A
 *    bucket that is reached through several schema types (the same entity
 *    before and after a `define`) gets the trees of all of them, as a
 *    union. A reader asks each of them for a field.
 *
 * Example outcomes:
 * - `RelationLinksByBucket<[typeof postEntity]>` ->
 *   `{ posts: { author: ...; comments: ...; meta: ... }; users: {};
 *   comments: {} }`
 * - `RelationLinksByBucket<SchemaNode>` ->
 *   `Record<string, TreeFields<RelationLink>>`
 */
export type RelationLinksByBucket<S> =
  IsWideSchema<S> extends true
    ? Record<string, TreeFields<RelationLink>>
    : MergeBuckets<RelationLinksUnion<S>>;
