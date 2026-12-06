// ============================================================================
// RELATION PATHS
// ============================================================================
//
// Which fields of an entity a schema declares as LIST relations, as dotted
// paths. The schema-bound adapters use it to say which relation paths a
// bucket has:
//
//   adapter.graph.query.bucket('posts').relationIdList('p1', 'comments');
//   //                                                       ^ only 'comments'
//
// This is the type-level twin of `createRelationResolver` in the adapter,
// which reads the same information from the schema at runtime.
//
// The paths are read off the tree of relation links, which the second half
// of this file builds (RELATION LINKS). Nothing else says which fields are
// list relations.
//
// 1. A link of the kind `entityList` is a list relation. Its path is the
//    names of the fields that lead to it, joined with dots.
// 2. A link of the kind `entity` holds one entity: no path.
// 3. An object in the tree continues the path with the names of its
//    fields.
// 4. A link inside a list of the tree has no path. A relation behind a
//    list of plain objects (`items[].parts`) is one list per item, and no
//    single path leads to it.
//
// The reading itself is not written here. It is `LeafPaths` in
// `utils/type-utils`, the paths to the leaves of any tree. Here a leaf is
// a link, and the links of the kind `entityList` are the ones that count.
//
// There are two questions, and two parts in this file:
//
//   ListRelationPath            the paths inside ONE entity's definition
//   ListRelationPathsByBucket   those paths for EVERY bucket a schema reaches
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

import type { IterableElement, UnknownArray, ValueOf } from 'type-fest';
import type {
  EntityOrListSchema,
  RouteSchema,
  SkipSelfReference
} from './types.atomic';
import type { MergeBuckets } from './types.buckets';
import type { IsWideSchema } from './types.common';
import type { EntitySchemaShape } from './types.shape';
import type { PlanKind, SlotKind } from '../schema-plan';
import type { LeafPaths, TreeFields } from '../../utils/type-utils';

// ============================================================================
// PART 1: the paths inside ONE definition
// ============================================================================

/** A link that holds a list of entities: what a list relation path leads to. */
type EntityListLink = RelationLink<typeof PlanKind.ENTITY_LIST>;

/**
 * EntityListPathsOfLinks<Links>
 * -----------------------------
 * The list relation paths of the tree of one bucket: the paths to its
 * links of the kind `entityList`.
 *
 * 1. It is `LeafPaths` with a link as the leaf. The four points at the
 *    head of this file are what that gives.
 * 2. A bucket that is reached through several schema types has several
 *    trees, as a union. The paths of all of them are the result.
 *
 * Type parameters:
 * - `Links`: the tree of relation links (`RelationLinksOf`), or a union
 *   of such trees
 *
 * Example outcomes:
 * - `EntityListPathsOfLinks<RelationLinksOf<(typeof
 *   postEntity)['definition']>>` -> `'comments' | 'meta.reviewers'`
 * - `EntityListPathsOfLinks<{ a: RelationLink<'entityList', 'users'> }
 *   | { b: RelationLink<'entityList', 'users'> }>` -> `'a' | 'b'`
 * - `EntityListPathsOfLinks<{ items: { parts: RelationLink<'entityList',
 *   'products'> }[] }>` -> `never` (a link inside a list has no path)
 * - `EntityListPathsOfLinks<{}>` -> `never` (no relations)
 * - `EntityListPathsOfLinks<TreeFields<RelationLink>>` -> `string`
 */
export type EntityListPathsOfLinks<Links> = LeafPaths<
  Links,
  RelationLink,
  EntityListLink
>;

/**
 * ListRelationPath<Definition>
 * ----------------------------
 * Dotted paths of the LIST relations a definition declares.
 *
 * Contract:
 * - Input: `Definition`, the definition of an entity schema (or a plain
 *   object schema inside one)
 * - Result: a union of dotted paths
 *
 * Step-by-step:
 * 1) Tree phase:
 *    `RelationLinksOf<Definition>`
 *    - The relations of the definition, as a tree.
 *
 * 2) Paths phase:
 *    `EntityListPathsOfLinks<...>`
 *    - The paths of the list relations in that tree.
 *
 * Example:
 * ```ts
 * type Result = ListRelationPath<(typeof postEntity)['definition']>;
 *
 * // 1) Tree:
 * //   {
 * //     author: RelationLink<'entity', 'users'>;
 * //     comments: RelationLink<'entityList', 'comments'>;
 * //     meta: { reviewers: RelationLink<'entityList', 'users'>;
 * //             owner: RelationLink<'entity', 'users'> };
 * //   }
 * // 2) Paths:
 * //   'comments' | 'meta.reviewers'
 * ```
 *
 * Example outcomes:
 * - `ListRelationPath<{}>` -> `never` (no relations)
 * - `ListRelationPath<{ items: { product: typeof productEntity }[] }>` ->
 *   `never` (a list of plain objects)
 * - `ListRelationPath<ObjectSchemaNode>` -> `string` (an open field list)
 */
export type ListRelationPath<Definition> = EntityListPathsOfLinks<
  RelationLinksOf<Definition>
>;

// ============================================================================
// PART 2: the paths of EVERY bucket a schema reaches
// ============================================================================

/**
 * EntityListPathsOfLinksByBucket<LinksByBucket>
 * ---------------------------------------------
 * For every bucket: the list relation paths of its tree.
 *
 * Type parameters:
 * - `LinksByBucket`: bucket name to the tree of that bucket
 *   (`RelationLinksByBucket`)
 *
 * Example outcomes:
 * - `EntityListPathsOfLinksByBucket<{ posts: { comments:
 *   RelationLink<'entityList', 'comments'> }; comments: {} }>` ->
 *   `{ posts: 'comments'; comments: never }`
 */
export type EntityListPathsOfLinksByBucket<LinksByBucket> = {
  [Bucket in keyof LinksByBucket]: EntityListPathsOfLinks<
    LinksByBucket[Bucket]
  >;
};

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
 * 1) Tree phase:
 *    `RelationLinksByBucket<S>`
 *    - For every bucket the schema reaches, the tree of its relations.
 *    - For a schema that is only known as `SchemaNode` every bucket may
 *      have any tree.
 *
 * 2) Paths phase:
 *    `EntityListPathsOfLinksByBucket<...>`
 *    - For every bucket, the paths of the list relations in its tree. A
 *      bucket that may have any tree may have any path.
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
export type ListRelationPathsByBucket<S> = EntityListPathsOfLinksByBucket<
  RelationLinksByBucket<S>
>;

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

// The three handlers of the walk over a schema: an entity contributes its
// own record and whatever its definition reaches; a list and a plain
// object only lead further.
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
