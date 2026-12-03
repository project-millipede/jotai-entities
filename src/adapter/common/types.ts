import type { Atom, createStore } from 'jotai/vanilla';
import type { ArrayElement, UnknownArray } from 'type-fest';
import type { RelationLink } from '../../normalizer';
import type { PlanKind } from '../../normalizer/schema-plan';
import type {
  KeyRecords,
  KeysOfUnion,
  Projected,
  Swap,
  ValueOfKey
} from '../../utils/type-utils';

export type AdapterStore = Pick<
  ReturnType<typeof createStore>,
  'get' | 'set' | 'sub'
>;

/**
 * Type-level tag for a bucket map that states its list relation paths.
 *
 * The key is a symbol so that it never shows up as a bucket: bucket keys are
 * the map's STRING keys (`BucketKey`). The symbol is only declared, never
 * created; a bucket map is a type and has no runtime value to put it on.
 *
 * Why a symbol here, when `INPUT_TYPE_ANCHOR` on a schema is a plain optional
 * field:
 * - An optional field cannot tell a tagged map from an untagged one. Every
 *   bucket map would match `WithRelationPaths`, and the string-keyed map the
 *   runtime is typed with would lose its relation paths (`never`).
 * - A required field would be one of the map's string keys, so it would
 *   count as a bucket: `bucket('RELATION_PATHS_ANCHOR')` would be accepted,
 *   with the paths map as its "entity record".
 * - The cost of the symbol is that its identity is part of the exported
 *   declarations.
 */
declare const RELATION_PATHS: unique symbol;

/**
 * Attaches list relation paths to a bucket map: `TPaths` maps a bucket key to
 * the union of that bucket's list relation paths.
 *
 *   type Buckets = { posts: Post } & WithRelationPaths<{ posts: 'comments' }>;
 *
 * The adapters build their bucket maps this way, from the schema they are
 * bound to, so the types claim exactly what the runtime enforces.
 *
 * The paths are kept as records, one per bucket (`KeyRecords`), and not as
 * the object that is passed in. The functions that take a bucket and one
 * of its paths (`appendIds<K>`, `relationIdListAtom<K>`) ask for the paths
 * of a bucket that is not known yet. Read from the object, whatever stands
 * in its body would run again in every one of them. See "Key records" in
 * `utils/type-utils`.
 *
 *   // passed in: { posts: 'comments'; users: never }
 *   // kept:      Record<'posts', 'comments'> | Record<'users', never>
 */
export type WithRelationPaths<TPaths> = {
  readonly [RELATION_PATHS]: KeyRecords<TPaths>;
};

/**
 * The list relation paths of one bucket.
 *
 * - Bucket map tagged with `WithRelationPaths` (what an adapter gets from its
 *   schema): exactly the paths the schema declares for that bucket; `never`
 *   for a bucket the schema does not describe.
 * - Untagged bucket map: any `string`. This is the string-keyed map the
 *   runtime itself is typed with; which paths are relations is decided there
 *   by the schema at runtime, never read off an entity's field types.
 *
 * The paths of the bucket are looked up in the records the tag keeps
 * (`ValueOfKey`); see `WithRelationPaths`. A bucket that no record names
 * has no path.
 */
export type BucketRelationPath<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> =
  TBuckets extends { readonly [RELATION_PATHS]: infer TPathRecords }
    ? K extends KeysOfUnion<TPathRecords>
      ? Extract<ValueOfKey<TPathRecords, K>, string>
      : never
    : string;

export type EntityRecord = Record<string, unknown>;

/**
 * The paths that continue below one key.
 *
 * @example
 * type Below = PathsBelowKey<'comments' | 'meta.editors' | 'meta.owner', 'meta'>;
 * // => 'editors' | 'owner'
 */
type PathsBelowKey<
  TPaths extends string,
  TKey
> = TPaths extends `${TKey & string}.${infer TRest}` ? TRest : never;

/**
 * An object type without the values at the given dotted paths.
 *
 * 1. A path of one segment removes that key. A longer path removes the key
 *    at its end and leaves the objects on the way to it.
 * 2. Everything the paths do not reach keeps its exact type.
 * 3. When the paths are not known (`string`), nothing can be removed and the
 *    type is returned as it is.
 *
 * @example
 * type Post = { id: string; meta: { note: string; editors: string[] }; comments: string[] };
 *
 * type Fields = OmitPaths<Post, 'comments' | 'meta.editors'>;
 * // => { id: string; meta: { note: string } }
 */
export type OmitPaths<TObject, TPaths extends string> = string extends TPaths
  ? TObject
  : [TPaths] extends [never]
    ? TObject
    : TObject extends readonly unknown[]
      ? TObject
      : TObject extends object
        ? {
            [TKey in keyof TObject as TKey extends TPaths
              ? never
              : TKey]: [PathsBelowKey<TPaths, TKey>] extends [never]
              ? TObject[TKey]
              : OmitPaths<TObject[TKey], PathsBelowKey<TPaths, TKey>>;
          }
        : TObject;

/**
 * The fields of an entity of one bucket: its record without its list
 * relations.
 *
 * 1. Bucket map that states its list relation paths (what an adapter gets
 *    from its schema): the entity type without those paths.
 * 2. Bucket map that does not: the entity type as it is, because which paths
 *    are lists is then known at runtime only.
 *
 * @example
 * // posts: { id: string; title: string; comments: string[] }, 'comments' is
 * // declared as a list relation.
 * type PostFields = EntityFieldsOf<Buckets, 'posts'>;
 * // => { id: string; title: string }
 */
export type EntityFieldsOf<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> = OmitPaths<TBuckets[K], BucketRelationPath<TBuckets, K>>;

/**
 * Type-level tag for a bucket map that states the relation links of its
 * buckets. A symbol, for the reasons given at `RELATION_PATHS`.
 */
declare const RELATION_LINKS: unique symbol;

/**
 * Attaches relation links to a bucket map: `TLinks` maps a bucket key to the
 * tree of the relations of that bucket's entities
 * (`TreeFields<RelationLink>`).
 *
 * @example
 * type Buckets = { posts: StoredPost; users: User } & WithRelationLinks<{
 *   posts: { author: { kind: 'entity'; target: 'users' } };
 *   users: {};
 * }>;
 */
export type WithRelationLinks<TLinks> = {
  readonly [RELATION_LINKS]: TLinks;
};

/**
 * The atom of a linked entity of one bucket.
 *
 * 1. It is the type of what `linkedEntityAtom(bucket, id)` hands out, and of
 *    what stands in a relation field of a linked entity. The two are one
 *    type.
 * 2. It is the name for what a component is passed: the prop of a row that
 *    is handed the atom of a comment.
 * 3. For a bucket without relations it is an atom of the entity type as it
 *    is declared. No name of its own is needed there.
 *
 * @example
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;
 * // => Atom<{ id: string; body: string;
 * //           author: Atom<User | undefined> } | undefined>
 *
 * type UserAtom = LinkedAtomOf<Buckets, 'users'>;
 * // => Atom<User | undefined>: a user has no relations
 */
export type LinkedAtomOf<
  TBuckets extends EntityBucketMap,
  TTarget extends string
> = Atom<LinkedEntityOf<TBuckets, TTarget> | undefined>;

// ---------------------------------------------------------------------
// The linked entity
//
// The linked entity is the stored entity, projected along the tree of
// its relations (`Projected` in `utils/type-utils`). It takes two steps:
//
// 1. The tree of links (`Tree<RelationLink>`) becomes a tree of swaps
//    (`SwapsOf`): every link says what its relation is exchanged for
//    (`SwapOfLink`).
// 2. The stored type is read along that tree (`Projected`).
//
// The first step reads the tree alone. The second is not written here:
// it goes through the stored type and the tree together, the way
// `linkValue` of the linked selectors goes through the stored value and
// the plan.
// ---------------------------------------------------------------------

/**
 * What the ids of a list relation are exchanged for.
 *
 * 1. A slice of its own: one atom. Its value is the list of the atoms of
 *    the targets, or `undefined` once the entity no longer keeps that
 *    list.
 * 2. Stored with a plain object inside a list (`TInList`): a plain list
 *    of atoms.
 */
type LinkedAtomList<
  TBuckets extends EntityBucketMap,
  TTarget extends string,
  TInList extends boolean
> = TInList extends true
  ? LinkedAtomOf<TBuckets, TTarget>[]
  : Atom<LinkedAtomOf<TBuckets, TTarget>[] | undefined>;

/** An `entityList` link: the list of ids is exchanged. */
type SwapOfListLink<
  TLink extends RelationLink,
  TBuckets extends EntityBucketMap,
  TInList extends boolean
> =
  TLink extends RelationLink<typeof PlanKind.ENTITY_LIST, infer TTarget>
    ? Swap<readonly unknown[], LinkedAtomList<TBuckets, TTarget, TInList>>
    : never;

/**
 * What one link exchanges (`Swap`).
 *
 * 1. `entity`: the id is exchanged for the atom of the target.
 * 2. `entityList`: the list of ids is exchanged, see `LinkedAtomList`.
 * 3. What the stored type allows besides the relation (`undefined` of an
 *    optional field, `null`) stays. That is said by `Swap`.
 */
type SwapOfLink<
  TLink extends RelationLink,
  TBuckets extends EntityBucketMap,
  TInList extends boolean
> =
  TLink extends RelationLink<typeof PlanKind.ENTITY, infer TTarget>
    ? Swap<string, LinkedAtomOf<TBuckets, TTarget>>
    : SwapOfListLink<TLink, TBuckets, TInList>;

/** An object of the tree: every field becomes its tree of swaps. */
type SwapFields<
  TNode,
  TBuckets extends EntityBucketMap,
  TInList extends boolean
> = { [K in keyof TNode]: SwapsOf<TNode[K], TBuckets, TInList> };

/**
 * A branch of the tree: a list, or an object. Inside a list `TInList` is
 * `true`.
 */
type SwapBranch<
  TNode,
  TBuckets extends EntityBucketMap,
  TInList extends boolean
> = TNode extends UnknownArray
  ? SwapsOf<ArrayElement<TNode>, TBuckets, true>[]
  : SwapFields<TNode, TBuckets, TInList>;

/**
 * The tree of links of a bucket as a tree of swaps: the same tree, with
 * every link exchanged for what it says about its relation
 * (`SwapOfLink`).
 *
 * 1. A link: its swap.
 * 2. A list or an object: the same list or object, node by node.
 * 3. A union of trees is several trees for one place. Each of them
 *    becomes its tree of swaps.
 *
 * Type parameters:
 * - `TNode`: the tree of links, or one node of it
 * - `TBuckets`: the bucket map the targets are found in
 * - `TInList`: `true` inside a list; left out by a caller
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; text: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   comments: Comment[];
 *   meta: { owner: User; words: number };
 * };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment],
 *   meta: { owner: user }
 * });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * type UserAtom = LinkedAtomOf<Buckets, 'users'>;
 * type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;
 * type CommentsAtom = Atom<CommentAtom[] | undefined>;
 *
 * // Step 1. The tree of `posts`:
 * // { author: RelationLink<'entity', 'users'>;
 * //   comments: RelationLink<'entityList', 'comments'>;
 * //   meta: { owner: RelationLink<'entity', 'users'> } }
 * //
 * // The same tree as swaps:
 * // { author: Swap<string, UserAtom>;
 * //   comments: Swap<readonly unknown[], CommentsAtom>;
 * //   meta: { owner: Swap<string, UserAtom> } }
 *
 * // Step 2. The stored post, read along the tree of swaps. A line the
 * // tree has a swap on is exchanged, and every other line stays:
 * //
 * //   the stored post        LinkedPost
 * //   {                      {
 * //     id: string;            id: string;
 * //     title: string;         title: string;
 * //     author: string;        author: UserAtom;
 * //     comments: string[];    comments: CommentsAtom;
 * //     meta: {                meta: {
 * //       owner: string;         owner: UserAtom;
 * //       words: number;         words: number;
 * //     };                     };
 * //   }                      }
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 *
 * @example
 * // A list in the tree, twice.
 * type Product = { id: string; label: string };
 * type Post = { id: string; cells: { product: Product }[][] };
 *
 * const product = schema<Product>().entity('products');
 * const post = schema<Post>().entity('posts', { cells: [[{ product }]] });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * // The tree of `posts`: { cells: { product: link }[][] }. As swaps it is
 * // the same list of a list of an object, with one swap at `product`.
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 * // => { id: string; cells: { product: Atom<Product | undefined> }[][] }
 */
type SwapsOf<
  TNode,
  TBuckets extends EntityBucketMap,
  TInList extends boolean = false
> = TNode extends RelationLink
  ? SwapOfLink<TNode, TBuckets, TInList>
  : SwapBranch<TNode, TBuckets, TInList>;

/**
 * The linked entity of one bucket, from the tree of relations of that
 * bucket.
 *
 * 1. A tree without fields: the entity type as it is.
 * 2. A tree whose fields are not known: a plain record.
 * 3. Otherwise the entity type, linked field by field.
 *
 * Type parameters:
 * - `TBuckets`: the bucket map
 * - `K`: the name of the bucket
 * - `TFields`: the tree of the bucket, or a union of trees: one for each
 *   schema type the bucket was reached through (the same entity before
 *   and after a `define`)
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; author: User };
 *
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 *
 * // The tree of `users` has no field.
 * type LinkedUser = LinkedEntityOf<Buckets, 'users'>;
 * // => User
 *
 * // A schema that is only known as some schema: no tree is known.
 * type LinkedOfSome = LinkedEntityOf<
 *   GraphBucketMapFromSchema<SchemaNode>,
 *   'posts'
 * >;
 * // => Record<string, unknown>
 */
type LinkedByLinks<
  TBuckets extends EntityBucketMap,
  K extends string,
  TFields
> = [KeysOfUnion<TFields>] extends [never]
  ? TBuckets[K]
  : string extends KeysOfUnion<TFields>
    ? EntityRecord
    : Projected<TBuckets[K], SwapsOf<TFields, TBuckets>>;

/**
 * The linked entity of one bucket: the stored entity with every relation
 * exchanged for an atom.
 *
 * 1. Bucket map that states its relation links (what an adapter gets from
 *    its schema): the entity type of the bucket, with each relation as the
 *    atom of the linked entity of its target bucket.
 * 2. The target is found by its bucket. So an entity has one linked type,
 *    whichever way it is reached, also through a circle.
 * 3. A bucket without relations: its entity type as it is.
 * 4. Bucket map that states no links, or links that are not known: a plain
 *    record. Which fields are relations is then known at runtime only.
 * 5. `K` is any string, not only a key of the map: a relation names its
 *    target by a bucket name, and the type of that target is asked for
 *    with the very same name. So the atom in a relation field and the atom
 *    asked for directly have one type, and the compiler sees that without
 *    working either of them out.
 *
 * @example
 * // posts: { id: string; title: string; author: string; comments: string[] }
 * // tree of posts: author (entity -> users),
 * //                comments (entityList -> comments)
 * type LinkedPost = LinkedEntityOf<Buckets, 'posts'>;
 * // => { id: string; title: string;
 * //      author: Atom<LinkedUser | undefined>;
 * //      comments: Atom<Atom<LinkedComment | undefined>[] | undefined> }
 */
export type LinkedEntityOf<
  TBuckets extends EntityBucketMap,
  K extends string
> =
  TBuckets extends WithRelationLinks<infer TLinks>
    ? K extends keyof TLinks
      ? LinkedByLinks<TBuckets, K, TLinks[K]>
      : TBuckets[K]
    : EntityRecord;

export type EntityBucketMap = Record<string, EntityRecord>;

export type BucketKey<TBuckets extends EntityBucketMap> = Extract<
  keyof TBuckets,
  string
>;

export type BucketDictionary<TEntity extends EntityRecord> = Record<
  string,
  TEntity | undefined
>;

export type NormalizedPayload<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  TResult = unknown
> = {
  entities: Partial<{
    [K in BucketKey<TBuckets>]: BucketDictionary<TBuckets[K]> | undefined;
  }>;
  result: TResult;
};

/**
 * What ingest requires of a payload at compile time: an object of buckets and
 * a result. Nothing more.
 *
 * Ingest does not trust the payload beyond that. Every bucket and every entity
 * is checked with a guard before it is stored, and anything that is not an
 * entity record is skipped. Declaring the input this loosely is what lets a
 * payload typed from a schema (`NormalizedData<I, S>`) and a payload typed from
 * a bucket map (`NormalizedPayload<TBuckets>`) both be passed in as they are.
 */
export type IngestPayload = {
  entities: object;
  result: unknown;
};

export const RELATION_OP_KIND = {
  PATCH: 'patch',
  APPEND: 'append',
  PREPEND: 'prepend',
  REMOVE: 'remove',
  REPLACE: 'replace'
} as const;

type RelationOpsPatchByDiff = {
  kind?: typeof RELATION_OP_KIND.PATCH;
  add?: readonly string[];
  remove?: readonly string[];
};

type RelationOpsPatchByIds = {
  kind:
    | typeof RELATION_OP_KIND.APPEND
    | typeof RELATION_OP_KIND.PREPEND
    | typeof RELATION_OP_KIND.REMOVE
    | typeof RELATION_OP_KIND.REPLACE;
  ids: readonly string[];
};

/**
 * Patch instructions for a normalized relation-id array.
 *
 * Execution order is fixed:
 * 1) Remove phase
 *    - Remove every id listed in `remove`.
 *    - Retained ids keep their original order.
 * 2) Add phase
 *    - Append ids from `add` in the given order.
 *    - Only ids not already present are appended (dedupe).
 *
 * Guarantees:
 * - No duplicates in final array.
 * - No holes.
 * - Stable retained order.
 * - If an id is in both `remove` and `add`, it is re-added at the tail.
 *
 * Neutral behavior:
 * - The merge engine is policy-neutral.
 * - Caller encodes intent by shaping `add`/`remove`.
 *
 * Common patterns:
 * - Append one id:
 *   { add: ['c9'] }
 *
 * - Remove one id:
 *   { remove: ['c2'] }
 *
 * - Replace full list:
 *   { remove: existingIds, add: nextIds }
 *
 * - Insert at head (prepend):
 *   // existingIds = ['a', 'b']
 *   { remove: existingIds, add: ['c', ...existingIds] }
 *   // result => ['c', 'a', 'b']
 */
export type RelationOpsPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  relationPath: string;
} & (RelationOpsPatchByDiff | RelationOpsPatchByIds);

export type EntityMergePatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  partial: Partial<TBuckets[K]> & EntityRecord;
};

export type DeleteEntityPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  cascade?: boolean;
};

export const ADAPTER_MUTATION_KIND = {
  INGEST: 'ingest',
  ENTITY_MERGE: 'entity.merge',
  RELATION_OPS: 'relation.ops',
  ENTITY_DELETE: 'entity.delete'
} as const;

export type AdapterMutationKind =
  (typeof ADAPTER_MUTATION_KIND)[keyof typeof ADAPTER_MUTATION_KIND];

type AdapterEntityMutationTarget = {
  bucketKey: string;
  id: string;
};

export type AdapterIngestMutationEvent = {
  kind: typeof ADAPTER_MUTATION_KIND.INGEST;
  bucketKeys: string[];
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
};

export type AdapterEntityMergeMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.ENTITY_MERGE;
  changed: boolean;
};

export type AdapterRelationOpsMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.RELATION_OPS;
  relationPath: string;
  changed: boolean;
};

export type AdapterEntityDeleteMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.ENTITY_DELETE;
  deleted: boolean;
};

/**
 * Adapter mutation callback payload.
 *
 * `kind` is a strict discriminant. Consumers should switch on `kind` and
 * handle each variant exhaustively.
 */
export type AdapterMutationEvent =
  | AdapterIngestMutationEvent
  | AdapterEntityMergeMutationEvent
  | AdapterRelationOpsMutationEvent
  | AdapterEntityDeleteMutationEvent;

export type AdapterOptions = {
  onMutation?: (event: AdapterMutationEvent) => void;
  onDeleteCascade?: (input: { bucketKey: string; id: string }) => void;
};
