import type { ArrayElement, Join, UnknownArray } from 'type-fest';

/**
 * Narrow `keyof TObject` down to *only string keys*.
 *
 * Why this exists:
 *
 * 1) JavaScript reality:
 *    - Property keys are **string** or **symbol**.
 *    - Numeric property access is allowed and coerces to a string:
 *        obj[123]  // same as obj["123"]
 *
 * 2) TypeScript modeling:
 *    - For “string-indexed” objects
 *      (e.g. `Record<string, X>` / `{ [k: string]: X }`),
 *      TypeScript models `keyof TObject` as `string | number`.
 *    - This `number` is a typing convenience to reflect that numeric access is
 *      valid, not a statement that JS objects truly have “number keys”.
 *
 * 3) Practical motivation:
 *    - The extra `number` is annoying when you want to pass keys into APIs that
 *      expect plain `string` (e.g. `Set<string>.has(...)`) and when iterating
 *      keys safely.
 *
 * Note:
 * - This is a **type-level utility**, not a runtime type guard.
 *   It does not validate or coerce keys at runtime; it only affects
 *   TypeScript’s checking.
 *
 * Example:
 *   type InputRecord = Record<string, unknown>;
 *   type MixedKeys = keyof InputRecord;             // string | number
 *   type OnlyStringKeys = StringKeys<InputRecord>;  // string
 *
 * Equivalent forms:
 * - `Extract<keyof TObject, string>` (shown below)
 * - `keyof TObject & string` (intersection)
 */
export type StringKeys<TObject> = Extract<keyof TObject, string>;

/**
 * Typed `Object.keys` helper (string keys only).
 *
 * Why this exists:
 * - In JavaScript, `Object.keys(obj)` returns the object’s **own enumerable
 *   string keys** at runtime.
 * - In TypeScript, the return type is usually just `string[]`, because TS can’t
 *   generally know which specific keys exist for an arbitrary `TObject` at
 *   runtime.
 *
 * What this helper does:
 * - When you *do* know the runtime object matches its static type (common for
 *   object literals like registries/config maps), this helper narrows the
 *   result to `StringKeys<TObject>[]` so:
 *   - iterating keys stays aligned with the object type, and
 *   - `obj[key]` indexing doesn’t force you into unsafe casts everywhere.
 *
 * Note:
 * - This is a **type-level convenience**, not a runtime type guard.
 *   It does not validate keys.
 */
export function stringKeysOf<TObject extends object>(
  obj: TObject
): Array<StringKeys<TObject>> {
  return Object.keys(obj) as Array<StringKeys<TObject>>;
}

/**
 * The keys of EVERY member of a union.
 *
 * Why this exists:
 *
 * 1) TypeScript modeling:
 *    - `keyof` on a union yields only the keys that ALL variants have in
 *      common.
 *    - That is correct (only shared keys are safe to read on "one or the
 *      other"), but it is not what is wanted when the question is "which keys
 *      occur at all?".
 *
 * 2) Practical motivation:
 *    - Collecting the keys of each variant is the first step whenever a union
 *      of objects is turned into one object (see `MergeBuckets` in
 *      `normalizer/types/types.buckets.ts`).
 *
 * Non-union vs union behavior:
 * - If `Union` is a single object type (non-union), no special distribution is
 *   needed: this evaluates once as `keyof Union`.
 * - If `Union` is a union of variants (`A | B | ...`), distribution is required
 *   so each variant is evaluated independently and the results are re-unioned.
 *
 * Example:
 *   type Variants = { a: 1 } | { b: 2; c: 3 };
 *   type SharedKeys = keyof Variants;        // never
 *   type AllKeys = KeysOfUnion<Variants>;    // 'a' | 'b' | 'c'
 *
 * Distributive conditional (TypeScript pattern):
 * This is the one place that explains the pattern in full. Every other type
 * that starts with `X extends unknown ? ... : never` refers to it.
 *
 * 1) Trigger:
 *    - `Union` appears “naked” on the left side of `extends`
 *      (`Union extends ... ? ... : ...`).
 *    - When `Union` is a union, TypeScript evaluates the conditional once per
 *      union member.
 *
 * 2) Effect:
 *    - For `Union = A | B`, the expression
 *      `Union extends unknown ? keyof Union : never`
 *      becomes:
 *      `keyof A | keyof B`.
 *
 * 3) Why `unknown`:
 *    - `unknown` is used only to make the condition trivially true for all
 *      types, so the conditional serves purely as a distribution mechanism.
 *    - It does not narrow, filter, or otherwise change `Union`.
 *
 * Why the pattern is not extracted further:
 * - TypeScript has no direct way to pass "a type function" as an argument, so
 *   there is no plain `Distribute<Union, F>`.
 * - It can be emulated: an interface with an `input` and an `output` member,
 *   where `output` is written in terms of `this['input']`. That needs one
 *   such interface for every use, and `this` is not allowed inside a nested
 *   object type, so it is more code and more fragile than the one line it
 *   would replace.
 * - So the conditional is written in every type that needs it, and this type
 *   shares one common RESULT of it.
 *
 * Note:
 * - This is a **type-level utility**. It has no runtime counterpart.
 * - `KeysOfUnion<never>` is `never`: there is no variant to read a key from.
 */
export type KeysOfUnion<Union> =
  // Union distribution: evaluated once per union member.
  Union extends unknown
    ? // Read the keys of this one variant.
      keyof Union
    : never;

/**
 * SetFieldTypes<Base, NewTypes>
 * -----------------------------
 * A type with the types of some of its fields exchanged.
 *
 * What it does:
 * 1. A field that `NewTypes` names gets the type it has there. Every other
 *    field keeps its own type.
 * 2. Every field keeps its marks: a field that is optional or readonly in
 *    `Base` is optional or readonly in the result, exchanged or not.
 * 3. A name in `NewTypes` that `Base` has no field for adds nothing.
 * 4. A union is gone through member by member, so each member keeps the
 *    fields that only it has.
 *
 * Type parameters:
 * - `Base`: the type whose fields are exchanged.
 * - `NewTypes`: field name to the new type of that field.
 *
 * Example:
 *   type Base = {
 *     a: string;
 *     readonly b: number;
 *     c?: boolean;
 *   };
 *
 *   // 1 and 2: the named fields get their new type, and keep their marks.
 *   type Changed = SetFieldTypes<Base, { b: string; c: string[] }>;
 *   // => {
 *   //   a: string;
 *   //   readonly b: string; // was number, still readonly
 *   //   c?: string[];       // was boolean, still optional
 *   // }
 *
 *   // 3: a name the type has no field for adds nothing.
 *   type Unchanged = SetFieldTypes<Base, { d: number }>;
 *   // => Base
 *
 *   // 4: a union is gone through member by member.
 *   type Variants = { a: number; b: number } | { a: number; c: number };
 *   type Either = SetFieldTypes<Variants, { a: string }>;
 *   // => { a: string; b: number } | { a: string; c: number }
 *
 * What type-fest has for this job:
 * 1. `Merge<Base, NewTypes>` and `OverrideProperties<Base, NewTypes>` give
 *    every named field a new type of its own. An exchanged field takes the
 *    marks of `NewTypes`, not those of `Base`.
 * 2. `SetFieldType<Base, Keys, NewType>` keeps the marks of `Base`. It
 *    gives all the fields it is told the same new type.
 *
 * Example, with the `Base` from above:
 *   type Merged = Merge<Base, { b: string; c: string[] }>;
 *   // => {
 *   //   a: string;
 *   //   b: string;   // no longer readonly
 *   //   c: string[]; // no longer optional
 *   // }
 *   // `OverrideProperties` gives the same type.
 *
 *   type OneType = SetFieldType<Base, 'b' | 'c', string>;
 *   // => {
 *   //   a: string;
 *   //   readonly b: string; // still readonly
 *   //   c?: string;         // still optional, but not string[]
 *   // }
 *
 * In short:
 *                        a type per field   marks of `Base` kept
 *   Merge                yes                no
 *   OverrideProperties   yes                no
 *   SetFieldType         no                 yes
 *   SetFieldTypes        yes                yes
 */
export type SetFieldTypes<Base, NewTypes> = {
  [Key in keyof Base]: Key extends keyof NewTypes ? NewTypes[Key] : Base[Key];
};

// ---------------------------------------------------------------------
// Key records
//
// WARNING: finish first, read the results after.
//
// This section is about the work of the compiler, not about a result. A
// type that breaks the rule below is still correct. Nothing reports it: no
// error, no warning. Only the type check gets slower, a little more with
// every function that is added.
//
// The problem, in general:
//
// 1. An object type can carry a calculation in its body: for every key,
//    the value is worked out from a source.
//
//      type Values = { [Key in keyof Source]: Calculation<Source[Key]> };
//
// 2. A function can read such an object with a key that is a type
//    parameter. Inside the function the key is not known.
//
//      declare function read<K extends keyof Values>(
//        key: K,
//        value: Values[K]
//      ): void;
//
// 3. To say what `Values[K]` is, the compiler puts `K` into the body:
//    `Calculation<Source[K]>`. The calculation runs on a key that is not
//    known, and it runs again for every function that reads the object
//    this way.
//
// The rule:
//
// 1. Work every value out first, each with its key known, and keep the
//    results: one record per key (`KeyRecords`).
// 2. Hand the records on, not the object. A reader with an open key
//    looks its value up in them (`ValueOfKey`).
// 3. No reader can break the rule. A union of records cannot be read
//    directly: `Records[K]` is an error.
//
// Read directly, every function runs the calculation:
//
//    the calculation                  the object             a function <K>
//           |                              |                        |
//           |                              | readA: value of K?     |
//           |                              |<-----------------------|
//           |  K is put into the body      |                        |
//           |<-----------------------------|                        |
//           |  runs, key not known         |                        |
//           |                              |                        |
//           |                              | readB: value of K?     |
//           |                              |<-----------------------|
//           |  K is put into the body      |                        |
//           |<-----------------------------|                        |
//           |  runs again                  |                        |
//
// Kept as records, the calculation runs once and the functions look up:
//
//    the calculation                  the records            a function <K>
//           |                              |                        |
//           |  per key, key known          |                        |
//           |----------------------------->|                        |
//           |                              |                        |
//           |                              | readA: value of K?     |
//           |                              |<-----------------------|
//           |                              | one look-up            |
//           |                              |                        |
//           |                              | readB: value of K?     |
//           |                              |<-----------------------|
//           |                              | one look-up            |
//
// The example of this section: two buckets and where their relations
// stand. A list of bucket names is a list relation.
//
//   type Links = {
//     posts: { author: 'users'; comments: 'comments'[] };
//     users: {};
//   };
//
//   // The calculation: the fields that hold a list.
//   type ListFields<Fields> = {
//     [Field in keyof Fields]: Fields[Field] extends readonly unknown[]
//       ? Field
//       : never;
//   }[keyof Fields];
//
//   // An object with the calculation in its body.
//   type ListFieldsByBucket = {
//     [Bucket in keyof Links]: ListFields<Links[Bucket]>;
//   };
//   // => { posts: 'comments'; users: never }
//
//   // The same values, as records.
//   type ListFieldRecords = KeyRecords<ListFieldsByBucket>;
//   // => Record<'posts', 'comments'> | Record<'users', never>
//
// These are types only. Nothing runs, and no data is read or changed.
// ---------------------------------------------------------------------

/**
 * KeyRecords<Source>
 * ------------------
 * The values of an object, worked out and kept as records with one key
 * each.
 *
 * WARNING: an object that functions read with an open key is handed on as
 * these records. The head of this section says why.
 *
 * 1. Each value is read with its key known (`Source[Key]`). A calculation
 *    in the body of `Source` runs here, once per key.
 * 2. Several keys give several records, as a union.
 * 3. A value is read with `ValueOfKey`. A union of records cannot be read
 *    directly: `Records[K]` is an error.
 *
 * Type parameters:
 * - `Source`: an object type, with or without a calculation in its body
 * - `Key`: the keys a record is made for; left out, all keys of `Source`
 *
 * Example outcomes:
 * - `KeyRecords<ListFieldsByBucket>` ->
 *   `Record<'posts', 'comments'> | Record<'users', never>`
 * - `KeyRecords<ListFieldsByBucket, 'posts'>` ->
 *   `Record<'posts', 'comments'>`
 * - `KeyRecords<{ a: 1; b: 2 }>` -> `Record<'a', 1> | Record<'b', 2>`
 * - `KeyRecords<Record<string, string>>` -> `Record<string, string>`
 * - `KeyRecords<{}>` -> `never`
 */
export type KeyRecords<
  Source,
  Key extends keyof Source = keyof Source
> = Key extends unknown ? Record<Key, Source[Key]> : never;

/**
 * ValueOfKey<Records, Key>
 * ------------------------
 * The value that records hold for one key.
 *
 * 1. It is one look-up. No calculation stands here, so it is the same
 *    work with a key that is known and with one that is not.
 * 2. A key that no record has gives `never`.
 *
 * Type parameters:
 * - `Records`: a union of records with one key each (`KeyRecords`)
 * - `Key`: the key that is looked up
 *
 * Example:
 * ```ts
 * type ListFieldRecords = KeyRecords<ListFieldsByBucket>;
 *
 * declare function appendIds<K extends keyof ListFieldsByBucket>(
 *   bucket: K,
 *   field: ValueOfKey<ListFieldRecords, K>
 * ): void;
 *
 * appendIds('posts', 'comments'); // accepted
 * appendIds('posts', 'author'); // error: `author` holds one entity
 * appendIds('users', 'comments'); // error: `users` has no list
 * ```
 *
 * What the type of `field` is inside `appendIds`, where `K` is not known:
 *
 *   // the object, read directly
 *   ListFieldsByBucket[K]            ->  ListFields<Links[K]>
 *   // the records, looked up
 *   ValueOfKey<ListFieldRecords, K>  ->  one look-up in the records
 *   // the records, read directly
 *   ListFieldRecords[K]              ->  error, `K` cannot index them
 *
 * Example outcomes:
 * - `ValueOfKey<Record<'posts', 'comments'> | Record<'users', never>,
 *   'posts'>` -> `'comments'`
 * - `ValueOfKey<Record<'posts', 'comments'>, 'tags'>` -> `never`
 */
export type ValueOfKey<Records, Key extends PropertyKey> =
  Records extends Record<Key, infer Value> ? Value : never;

// ---------------------------------------------------------------------
// Tree
//
// A tree of any depth with leaves of one type. A tree is a leaf or a
// branch, and a branch is a list or an object:
//
//   Tree       = Leaf | TreeBranch
//   TreeBranch = TreeList | TreeFields
//
// It says WHERE something stands inside a type, in the shape of that
// type. The example of this section: where the relations of a post stand,
// each leaf naming the bucket its relation leads to.
// ---------------------------------------------------------------------

/**
 * A list in a tree: every element is a tree.
 *
 * Example:
 *   // The comments of a post: each element leads to `comments`.
 *   const comments: TreeList<'comments'> = ['comments'];
 */
export type TreeList<Leaf> = readonly Tree<Leaf>[];

/**
 * An object in a tree: every field is a tree.
 *
 * Example:
 *   const post: TreeFields<'users' | 'comments'> = {
 *     author: 'users',
 *     comments: ['comments']
 *   };
 */
export type TreeFields<Leaf> = { [field: string]: Tree<Leaf> };

/** What is not a leaf in a tree: a list, or an object. */
export type TreeBranch<Leaf> = TreeList<Leaf> | TreeFields<Leaf>;

/**
 * Tree<Leaf>
 * ----------
 * A tree of any depth with leaves of one type. A type that is read along
 * it does something at the places the tree has a leaf for.
 *
 * 1. A tree is a leaf or a branch (`TreeBranch`). A branch is a list of
 *    trees (`TreeList`) or an object whose fields are trees
 *    (`TreeFields`).
 * 2. The types name each other, so a tree of any depth is this one type.
 * 3. Which of the three a tree is can be read off the value: a list is a
 *    list, an object of trees is an object. So the leaf type has to be
 *    neither.
 *
 * Type parameters:
 * - `Leaf`: the type of a leaf.
 *
 * Example:
 *   // Where the relations of a post stand. A leaf names the bucket its
 *   // relation leads to.
 *   type Relations = Tree<'users' | 'comments'>;
 *
 *   const leaf: Relations = 'users';
 *   const list: Relations = ['comments'];
 *   const deep: Relations = {
 *     author: 'users',
 *     comments: ['comments'],
 *     meta: { owner: 'users' }
 *   };
 *
 *   // A value with something else at a leaf is no tree.
 *   const wrong: Relations = { author: 'posts' }; // error
 *
 * What type-fest has for this job:
 * 1. `JsonValue` is such a tree with its leaves fixed: string, number,
 *    boolean and null.
 * 2. `Schema<Type, Value>` is a tree in the shape of one given type, with
 *    the same value type at every leaf.
 * 3. Neither takes the type of the leaf and leaves the shape open.
 */
export type Tree<Leaf> = Leaf | TreeBranch<Leaf>;

// ---------------------------------------------------------------------
// Leaves
//
// A recursion over a tree that builds no result of its own. It lists the
// leaves of the tree, each with the path that leads to it. What is made
// of that list is said by the type that reads it, and that type needs no
// recursion.
//
// A path is the list of the steps that lead to a leaf, in order. The step
// into an object is the name of the field. The step into a list is
// `number`: any element of the list.
//
// The example of this section: where the relations of a post stand, each
// leaf naming the bucket its relation leads to.
//
//   type Bucket = 'users' | 'comments' | 'tags';
//
//   type Relations = {
//     author: 'users';
//     comments: 'comments'[];
//     meta: { owner: 'users'; topic: 'tags' };
//   };
//
// The list of its leaves:
//
//   path                    leaf
//   ['author']              'users'
//   ['comments', number]    'comments'
//   ['meta', 'owner']       'users'
//   ['meta', 'topic']       'tags'
//
// These are types only. Nothing runs, and no data is read or changed.
//
// The types call each other in a circle, once for every list and every
// object of the tree. Each of them asks one question:
//
// 1. `Leaves`: one tree, or several?
// 2. `LeavesOfFields`: what do all fields of an object give?
// 3. `LeavesOfTree`: is this tree a leaf? Then it is the only one.
// 4. `LeavesOfBranch`: is the branch a list or an object? Both are
//    gone into.
//
// Two types read the list:
//
// 5. `LeafPaths`: the paths to the leaves that count.
// 6. `Projected`: a type, changed where the list has a swap.
// ---------------------------------------------------------------------

/**
 * LeafWithPath<Path, Leaf>
 * ------------------------
 * One leaf of a tree, with the path that leads to it.
 *
 * 1. `path` is the steps to the leaf, in order: the name of a field for
 *    an object, `number` for a list.
 * 2. A path of names only leads to one leaf. A path with `number` in it
 *    leads to one leaf per element of the list.
 *
 * Type parameters:
 * - `Path`: the path to the leaf
 * - `Leaf`: the leaf
 *
 * Example:
 *   // The owner in `meta: { owner: 'users' }`.
 *   type Owner = LeafWithPath<['meta', 'owner'], 'users'>;
 *   // => { path: ['meta', 'owner']; leaf: 'users' }
 *
 *   // A comment in `comments: 'comments'[]`.
 *   type Comment = LeafWithPath<['comments', number], 'comments'>;
 *   // => { path: ['comments', number]; leaf: 'comments' }
 */
export type LeafWithPath<Path extends readonly PropertyKey[], Leaf> = {
  path: Path;
  leaf: Leaf;
};

/**
 * PathInList<Path>
 * ----------------
 * Whether a path goes through a list: `number` is one of its steps.
 *
 * Type parameters:
 * - `Path`: the path
 *
 * Example:
 *   type Comment = PathInList<['comments', number]>; // => true
 *   type Owner = PathInList<['meta', 'owner']>;      // => false
 */
export type PathInList<Path extends readonly PropertyKey[]> =
  number extends ArrayElement<Path> ? true : false;

/**
 * LeavesOfBranch<Node, Leaf, Path>
 * --------------------------------
 * The leaves of a branch of the tree (`TreeBranch`): a list or an
 * object, and both are gone into.
 *
 * 1. A list: the leaves of its element. The path gets the step `number`.
 * 2. An object: the leaves of its fields. The path gets the name of each
 *    field (`LeavesOfFields`).
 *
 * Type parameters:
 * - `Node`: the list or the object
 * - `Leaf`: the type of a leaf
 * - `Path`: the path to the node
 *
 * Example:
 *   type Comments = LeavesOfBranch<'comments'[], Bucket, ['comments']>;
 *   // => LeafWithPath<['comments', number], 'comments'>
 *
 *   type Meta = LeavesOfBranch<
 *     { owner: 'users'; topic: 'tags' },
 *     Bucket,
 *     ['meta']
 *   >;
 *   // => LeafWithPath<['meta', 'owner'], 'users'>
 *   //  | LeafWithPath<['meta', 'topic'], 'tags'>
 */
type LeavesOfBranch<
  Node,
  Leaf,
  Path extends readonly PropertyKey[]
> = Node extends UnknownArray
  ? LeavesOfTree<ArrayElement<Node>, Leaf, [...Path, number]>
  : LeavesOfFields<Node, Leaf, Path>;

/**
 * LeavesOfTree<Node, Leaf, Path>
 * ------------------------------
 * The leaves of one tree. A tree is a leaf or a branch (`Tree`): a leaf
 * gives itself, a branch gives the leaves inside it
 * (`LeavesOfBranch`).
 *
 * Type parameters:
 * - `Node`: the tree
 * - `Leaf`: the type of a leaf
 * - `Path`: the path to the node
 *
 * Example:
 *   type Author = LeavesOfTree<'users', Bucket, ['author']>;
 *   // => LeafWithPath<['author'], 'users'>
 */
type LeavesOfTree<
  Node,
  Leaf,
  Path extends readonly PropertyKey[]
> = Node extends Leaf
  ? LeafWithPath<Path, Node>
  : LeavesOfBranch<Node, Leaf, Path>;

/**
 * LeavesOfFields<Fields, Leaf, Path>
 * ----------------------------------
 * The leaves of an object of the tree: what every field gives, all of
 * them together.
 *
 * Type parameters:
 * - `Fields`: the object; its fields are trees
 * - `Leaf`: the type of a leaf
 * - `Path`: the path to the object: empty at the top, `['meta']` inside
 *   `meta`. The path of a field is this path and the name of the field.
 *
 * Example:
 *   type InMeta = LeavesOfFields<
 *     { owner: 'users'; topic: 'tags' },
 *     Bucket,
 *     ['meta']
 *   >;
 *   // => LeafWithPath<['meta', 'owner'], 'users'>
 *   //  | LeafWithPath<['meta', 'topic'], 'tags'>
 */
type LeavesOfFields<Fields, Leaf, Path extends readonly PropertyKey[]> = {
  [Field in keyof Fields & string]: LeavesOfTree<
    Fields[Field],
    Leaf,
    [...Path, Field]
  >;
}[keyof Fields & string];

/**
 * Leaves<Fields, Leaf>
 * --------------------
 * The leaves of a tree, each with the path that leads to it
 * (`LeafWithPath`).
 *
 * 1. It builds no result of its own. A type that reads the tree picks
 *    from this list what it needs, and does not go through the tree
 *    again (`LeafPaths`, `Projected`).
 * 2. A leaf is found by its type (`Leaf`). So a leaf that is an object is
 *    not gone into.
 * 3. Lists and objects are gone into, to any depth.
 * 4. A union of trees is several trees. The leaves of all of them are
 *    the result.
 * 5. The tree has to name its fields. A tree that is only known as "some
 *    tree" (`TreeFields<Leaf>`) has no list of leaves, and a type that
 *    reads the list asks for that first.
 *
 * Type parameters:
 * - `Fields`: the tree, an object of trees, or a union of such objects
 * - `Leaf`: the type of a leaf
 *
 * Example:
 *   type Bucket = 'users' | 'comments' | 'tags';
 *
 *   // Where the relations of a post stand. A leaf names the bucket its
 *   // relation leads to.
 *   type Relations = {
 *     author: 'users';
 *     comments: 'comments'[];
 *     meta: { owner: 'users'; topic: 'tags' };
 *   };
 *
 *   type PostLeaves = Leaves<Relations, Bucket>;
 *   // => LeafWithPath<['author'], 'users'>
 *   //  | LeafWithPath<['comments', number], 'comments'>
 *   //  | LeafWithPath<['meta', 'owner'], 'users'>
 *   //  | LeafWithPath<['meta', 'topic'], 'tags'>
 */
export type Leaves<Fields, Leaf> = Fields extends unknown
  ? LeavesOfFields<Fields, Leaf, []>
  : never;

/**
 * PathOfLeaf<OneLeaf, Condition>
 * ------------------------------
 * The path one leaf of the list gives, written as one string: the names
 * of its path, joined with dots.
 *
 * 1. A leaf that does not count gives nothing.
 * 2. A leaf inside a list gives nothing. Its path has the step `number`
 *    and is not made of names only.
 * 3. The names are joined by `Join` of type-fest.
 *
 * Type parameters:
 * - `OneLeaf`: the leaf with its path, or a union of them; each is asked
 *   by itself
 * - `Condition`: the type a leaf has to be to count
 *
 * Example:
 *   type Owner = PathOfLeaf<LeafWithPath<['meta', 'owner'], 'users'>, 'users'>;
 *   // => 'meta.owner'
 *
 *   // Not a leaf that counts.
 *   type Topic = PathOfLeaf<LeafWithPath<['meta', 'topic'], 'tags'>, 'users'>;
 *   // => never
 *
 *   // Inside a list.
 *   type Comments = PathOfLeaf<
 *     LeafWithPath<['comments', number], 'comments'>,
 *     'comments'
 *   >;
 *   // => never
 */
type PathOfLeaf<OneLeaf, Condition> =
  OneLeaf extends LeafWithPath<infer Path extends readonly string[], Condition>
    ? Join<Path, '.'>
    : never;

/**
 * LeafPathsOfFields<Fields, Leaf, Condition>
 * ------------------------------------------
 * The paths of one tree.
 *
 * 1. A tree that is only known as "some tree" has no finite list of
 *    fields, so any path may be one: `string`.
 * 2. Every other tree has a list of leaves (`Leaves`), and each
 *    leaf is asked for its path (`PathOfLeaf`).
 *
 * Type parameters:
 * - `Fields`: the tree, an object of trees
 * - `Leaf`: the type of a leaf
 * - `Condition`: the type a leaf has to be to count
 *
 * Example:
 *   type None = LeafPathsOfFields<{}, Bucket, Bucket>; // => never
 *   type Any = LeafPathsOfFields<TreeFields<Bucket>, Bucket, Bucket>;
 *   // => string
 */
type LeafPathsOfFields<Fields, Leaf, Condition> = string extends keyof Fields
  ? string
  : PathOfLeaf<Leaves<Fields, Leaf>, Condition>;

/**
 * LeafPaths<Fields, Leaf, Condition>
 * ----------------------------------
 * The paths to the leaves of a tree that count: for each of them the
 * names of the fields that lead to it, joined with dots.
 *
 * 1. It is read off the list of leaves (`Leaves`) and has no
 *    recursion of its own.
 * 2. Which of the leaves count (`Condition`) is said apart from what a
 *    leaf is (`Leaf`). So a leaf that does not count is still known as a
 *    leaf and is not gone into.
 * 3. A leaf inside a list has no path here. A path leads to one leaf, and
 *    inside a list there is one leaf per element (`PathOfLeaf`).
 * 4. A union of trees is several trees. The paths of all of them are the
 *    result.
 *
 * Type parameters:
 * - `Fields`: the tree, an object of trees, or a union of such objects
 * - `Leaf`: the type of a leaf
 * - `Condition`: the type a leaf has to be to count, a part of `Leaf`
 *
 * Example:
 *   type Bucket = 'users' | 'comments' | 'tags';
 *
 *   type Relations = {
 *     author: 'users';
 *     comments: 'comments'[];
 *     meta: { owner: 'users'; topic: 'tags' };
 *   };
 *
 *   // The paths to every leaf. `comments` is a list: no path.
 *   type All = LeafPaths<Relations, Bucket, Bucket>;
 *   // => 'author' | 'meta.owner' | 'meta.topic'
 *
 *   // The paths to the leaves that lead to users.
 *   type ToUsers = LeafPaths<Relations, Bucket, 'users'>;
 *   // => 'author' | 'meta.owner'
 *
 *   // Two trees: the paths of both.
 *   type OfBoth = LeafPaths<{ a: 'users' } | { b: 'users' }, Bucket, Bucket>;
 *   // => 'a' | 'b'
 */
export type LeafPaths<Fields, Leaf, Condition> = Fields extends unknown
  ? LeafPathsOfFields<Fields, Leaf, Condition>
  : never;

// ---------------------------------------------------------------------
// Projection
//
// A projection goes through a type and changes it where a list of leaves
// has a swap for the path (`Leaves` of a tree of swaps). The swap
// says what stands there afterwards (`Swap`): which part of the type is
// exchanged, and for what. Everything else stays as it is.
//
// The example of this section: a post is stored with the ids of its
// relations. The tree has a swap where a relation stands, and the id is
// exchanged for the entity it points at.
//
// These are types only. Nothing runs, and no data is read or changed.
//
// The tree is not gone through here. That is done once, by `Leaves`.
// What is gone through is the type: it is nested too, and each of its
// fields is looked up in the list by its path. Each type below asks one
// question:
//
// 1. `ProjectedField`: is the name of this field a step of a leaf
//    (`FieldsWithLeaves`)? If not, the field stays.
// 2. `ProjectedValue`: does a swap stand at this path? Then the type is
//    exchanged (`ProjectedLeaf`). If not, the leaves are further in.
// 3. `ProjectedBranch`: are they inside a list (`ProjectedList`), or
//    behind a field (`ProjectedFields`)?
//
// `Projected` starts it, with the fields of the type at the top.
// ---------------------------------------------------------------------

/**
 * Marks a `Swap`. A symbol, so that an object of trees cannot be taken
 * for a swap, whatever its fields are called.
 */
declare const SWAP: unique symbol;

/**
 * Swap<From, To>
 * --------------
 * A leaf of the tree a type is projected with: what stands at its path
 * afterwards.
 *
 * 1. The part of the type that is `From` is exchanged for `To`.
 * 2. What else the type allows stays: the `undefined` of an optional
 *    field, `null`.
 *
 * Type parameters:
 * - `From`: the part of the type that is exchanged
 * - `To`: what it is exchanged for
 *
 * Example:
 *   type User = { id: string; name: string };
 *
 *   // An id is exchanged for the user it points at.
 *   type ToUser = Swap<string, User>;
 *
 *   type Stored = { author: string; reviewer?: string };
 *   type Relations = { author: ToUser; reviewer: ToUser };
 *
 *   type Linked = Projected<Stored, Leaves<Relations, ToUser>>;
 *   // => { author: User; reviewer?: User | undefined }
 */
export type Swap<From, To> = { readonly [SWAP]: { from: From; to: To } };

/** A swap: the part it names is exchanged, and the rest of the type stays. */
type ProjectedLeaf<Value, Leaf> =
  Leaf extends Swap<infer From, infer To> ? To | Exclude<Value, From> : Value;

/**
 * The swap the list has for one path; `never` when it has none.
 *
 * Type parameters:
 * - `Swaps`: the list
 * - `Path`: the path
 *
 * Example:
 *   type Swaps =
 *     | LeafWithPath<['author'], ToUser>
 *     | LeafWithPath<['meta', 'owner'], ToUser>;
 *
 *   type AuthorSwap = SwapOfPath<Swaps, ['author']>; // => ToUser
 *   type MetaSwap = SwapOfPath<Swaps, ['meta']>;     // => never
 */
type SwapOfPath<Swaps, Path extends readonly PropertyKey[]> = Swaps extends {
  path: Path;
  leaf: infer Leaf;
}
  ? Leaf
  : never;

/**
 * The leaves inside the list that stands at one path. Their paths go on
 * with the step `number`.
 *
 * Example:
 *   type Swaps =
 *     | LeafWithPath<['comments', number], ToComment>
 *     | LeafWithPath<['meta', 'owner'], ToUser>;
 *
 *   type InComments = LeavesInList<Swaps, ['comments']>;
 *   // => LeafWithPath<['comments', number], ToComment>
 *   type InMeta = LeavesInList<Swaps, ['meta']>; // => never
 */
type LeavesInList<Swaps, Path extends readonly PropertyKey[]> = Extract<
  Swaps,
  { path: readonly [...Path, number, ...PropertyKey[]] }
>;

/**
 * The leaves of one path: the swap that stands there, and the leaves
 * further in. The leaves of every other field are left out.
 *
 * Example:
 *   type Swaps =
 *     | LeafWithPath<['author'], ToUser>
 *     | LeafWithPath<['comments', number], ToComment>
 *     | LeafWithPath<['meta', 'owner'], ToUser>;
 *
 *   type MetaLeaves = LeavesOfPath<Swaps, ['meta']>;
 *   // => LeafWithPath<['meta', 'owner'], ToUser>
 *   type AuthorLeaves = LeavesOfPath<Swaps, ['author']>;
 *   // => LeafWithPath<['author'], ToUser>
 *   type TitleLeaves = LeavesOfPath<Swaps, ['title']>; // => never
 */
type LeavesOfPath<Swaps, Path extends readonly PropertyKey[]> = Extract<
  Swaps,
  { path: readonly [...Path, ...PropertyKey[]] }
>;

/**
 * The fields of the object at one path that have leaves: the step that
 * follows the path, in every path of the list that goes on.
 *
 * Example:
 *   type Swaps =
 *     | LeafWithPath<['author'], ToUser>
 *     | LeafWithPath<['comments', number], ToComment>
 *     | LeafWithPath<['meta', 'owner'], ToUser>;
 *
 *   type TopFields = FieldsWithLeaves<Swaps, []>;
 *   // => 'author' | 'comments' | 'meta'
 *   type MetaFields = FieldsWithLeaves<Swaps, ['meta']>; // => 'owner'
 *   type AuthorFields = FieldsWithLeaves<Swaps, ['author']>; // => never
 */
type FieldsWithLeaves<
  Swaps,
  Path extends readonly PropertyKey[]
> = Swaps extends { path: readonly [...Path, infer Field, ...PropertyKey[]] }
  ? Field
  : never;

/**
 * A list: every element of the type is read. The path of an element is
 * the path of the list and the step `number`.
 */
type ProjectedList<
  Value,
  Swaps,
  Path extends readonly PropertyKey[]
> = Value extends readonly (infer Item)[]
  ? ProjectedValue<Item, Swaps, [...Path, number]>[]
  : Value;

/**
 * One field of an object.
 *
 * 1. A field whose name is no step of a leaf stays as it is. That is
 *    asked by the name alone, so a field without leaves never looks
 *    through the list.
 * 2. Every other field is read on at its path, with its own leaves only
 *    (`LeavesOfPath`).
 *
 * WARNING: ask the name first, and hand on the leaves of the field only.
 * Looking every field up in the whole list gives the same types, and
 * nothing reports it. Only the type check gets slower, for an entity
 * with many fields and many relations:
 *
 *   wrong: every field looks through the whole list
 *
 *     id ─────────► author? reviewer? comments? meta.owner?
 *     title ──────► author? reviewer? comments? meta.owner?
 *     author ─────► author? reviewer? comments? meta.owner?
 *     work: fields × leaves
 *
 *   right: the name first, the list only for a field with leaves
 *
 *     id ─────────► no step of a leaf, stays
 *     title ──────► no step of a leaf, stays
 *     author ─────► author? reviewer? comments? meta.owner?
 *     work: fields + fields with leaves × leaves
 *
 * Type parameters:
 * - `Value`: the object type
 * - `Key`: the name of the field
 * - `Swaps`: the list
 * - `Path`: the path to the object
 */
type ProjectedField<
  Value,
  Key extends keyof Value,
  Swaps,
  Path extends readonly PropertyKey[]
> =
  Key extends FieldsWithLeaves<Swaps, Path>
    ? ProjectedValue<
        Value[Key],
        LeavesOfPath<Swaps, [...Path, Key]>,
        [...Path, Key]
      >
    : Value[Key];

/**
 * An object: every field of the type is read (`ProjectedField`).
 *
 * 1. A type that is no object stays.
 * 2. The question is asked so that an editor shows the result written
 *    out, field by field. Without it the result is shown under the name
 *    of this type.
 *
 * Type parameters:
 * - `Value`: the type that is read
 * - `Swaps`: the list
 * - `Path`: the path to the object: empty at the top, `['meta']` inside
 *   `meta`. The path of a field is this path and the name of the field.
 */
type ProjectedFields<
  Value,
  Swaps,
  Path extends readonly PropertyKey[]
> = Value extends object
  ? { [Key in keyof Value]: ProjectedField<Value, Key, Swaps, Path> }
  : Value;

/**
 * A branch: its leaves are inside a list (`ProjectedList`), or behind a
 * field (`ProjectedFields`).
 */
type ProjectedBranch<Value, Swaps, Path extends readonly PropertyKey[]> = [
  LeavesInList<Swaps, Path>
] extends [never]
  ? ProjectedFields<Value, Swaps, Path>
  : ProjectedList<Value, Swaps, Path>;

/**
 * The type at one path that has leaves: a swap stands there
 * (`ProjectedLeaf`), or the leaves are further in (`ProjectedBranch`).
 */
type ProjectedValue<Value, Swaps, Path extends readonly PropertyKey[]> = [
  SwapOfPath<Swaps, Path>
] extends [never]
  ? ProjectedBranch<Value, Swaps, Path>
  : ProjectedLeaf<Value, SwapOfPath<Swaps, Path>>;

/**
 * Projected<Value, Swaps>
 * -----------------------
 * A type, changed where a list of swaps has a swap for the path. Every
 * other part of the type stays as it is.
 *
 * 1. The list is the leaves of a tree of swaps (`Leaves`). The tree
 *    itself is not read here.
 * 2. The type is read field by field, each field at its path
 *    (`ProjectedField`).
 * 3. An empty list: no field is exchanged, and the type is the same as
 *    before.
 *
 * Type parameters:
 * - `Value`: the type that is read, an object type
 * - `Swaps`: the swaps with their paths, a union of `LeafWithPath`;
 *   `never` for none
 *
 * Example:
 *   type User = { id: string; name: string };
 *   type Comment = { id: string; text: string };
 *
 *   // A post as it is stored: a relation holds the id of its target.
 *   type StoredPost = {
 *     id: string;
 *     title: string;
 *     author: string;
 *     reviewer?: string;
 *     comments: string[];
 *     meta: { owner: string; words: number };
 *   };
 *
 *   // WHAT an id becomes.
 *   type ToUser = Swap<string, User>;
 *   type ToComment = Swap<string, Comment>;
 *
 *   // WHERE: the relations of a post.
 *   type Relations = {
 *     author: ToUser;
 *     reviewer: ToUser;
 *     comments: ToComment[];
 *     meta: { owner: ToUser };
 *   };
 *
 *   type Post = Projected<
 *     StoredPost,
 *     Leaves<Relations, ToUser | ToComment>
 *   >;
 *
 * The list of swaps, `Leaves<Relations, ToUser | ToComment>`:
 *
 *   path                    leaf
 *   ['author']              ToUser
 *   ['reviewer']            ToUser
 *   ['comments', number]    ToComment
 *   ['meta', 'owner']       ToUser
 *
 * The stored post and the result side by side. A line the list has a
 * swap for is exchanged, and every other line stays:
 *
 *   StoredPost             path in the list      Post
 *   {                                            {
 *     id: string;                                  id: string;
 *     title: string;                               title: string;
 *     author: string;      ['author']              author: User;
 *     reviewer?: string;   ['reviewer']            reviewer?: User;
 *     comments: string[];  ['comments', number]    comments: Comment[];
 *     meta: {                                      meta: {
 *       owner: string;     ['meta', 'owner']         owner: User;
 *       words: number;                               words: number;
 *     };                                           };
 *   }                                            }
 *
 * At each path the list has one of three things:
 *
 *   // 1. Nothing (`id`, `title`, `meta.words`): the type stays.
 *
 *   // 2. A swap (`author`, `meta.owner`): the id is exchanged. What
 *   //    else the type allows stays (`reviewer`: `User | undefined`).
 *
 *   // 3. Leaves further in (`comments`, `meta`): a list is read element
 *   //    by element, an object field by field, each as in 1 to 3.
 */
export type Projected<Value, Swaps> = ProjectedFields<Value, Swaps, []>;

/**
 * Names the kind of a value for an error message.
 *
 * 1. `null` is named `null`. `typeof null` would say `object`.
 * 2. Every other value is named by `typeof`, so an array is an `object`.
 *
 * @param value - The value to name.
 * @returns `null`, or what `typeof value` gives.
 *
 * @example
 * describeValueKind(7);         // => 'number'
 * describeValueKind(null);      // => 'null'
 * describeValueKind(['u1']);    // => 'object'
 */
export const describeValueKind = (value: unknown): string => {
  return value === null ? 'null' : typeof value;
};
