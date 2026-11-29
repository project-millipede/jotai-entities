# The adapter on the typed walk: the second part

State on 2026-11-29. It began as an experiment and is now two features.
Part 1 is on `main`, merged from `feature/typed-walk`. Part 2 is on a
branch of its own, `feature/typed-adapter`, created from `main`. Both
stand beside today's engine. Nothing of the engine is replaced, and
nothing is exported from the package. Whether the typed walk ever
replaces the engine is not decided.

The typed walk is kept in two parts that build on each other:

| Part | Document | Branch | Commit | What |
| --- | --- | --- | --- | --- |
| 1 | `typed-walk-1-standalone.md` | `main`, from `feature/typed-walk` | `b86a616` | `normalize` and `denormalize` on typed steps. No store, no adapter, no Jotai |
| 2 | this file | `feature/typed-adapter` | `0403eaf` | the adapter on top of part 1 |

This part needs part 1: it changes two files that part 1 adds. What a
typed step is, how schemas are written and why the walk needs no cast is
in part 1 and is not repeated here.

`main` has the linked read (`selectors.linkedEntityAtom`, see
`docs/two-ways-to-read.md`). It asks a schema for every relation of a
bucket, with the bucket it leads to, and this part gives it that: see
"Added 3" and "Added 4" below.

This part was built twice. It was first built before `main` had the
linked read, for the list relation paths alone, on the branch
`feature/typed-walk-adapter`; that branch was not merged. With the
linked read on `main` it was made again from `main`, as one change. What
it holds is that first form with the linked read added to it, and
"Added 1" to "Added 4" below keep the order in which it came about.

The code of this part adds three files and changes five:

| File | | What |
| --- | --- | --- |
| `src/adapter/core/typed-walk-bound.ts` | new | the adapter on top of typed steps |
| `src/tests/adapter/typed-walk-adapter.spec.ts` | new | the adapter, held against today's adapter |
| `src/tests/adapter/typed-walk-linked.spec.ts` | new | the plan of typed steps and the linked read, held against the real schemas |
| `src/normalizer/typed-walk.ts` | changed | what the adapter asks of a step, added to the walk of part 1: a step describes itself, states its plan node, and carries two more type-only marks. See "Where the adapter picks up the walk" |
| `src/tests/normalizer/typed-walk-proofs.spec.ts` | changed | one test more: steps of any type are held in one list and described |
| `src/normalizer/schema-plan.ts` | changed | the plan nodes take their target as a parameter; `TargetBucket` and `BucketPlan` are new. The plan of the engine is what it was |
| `src/adapter/common/schema-relations.ts` | changed | `RelationResolver` hands back a `BucketPlan`: what the adapter reads of a bucket and no more |
| `src/adapter/core/linked-selectors.ts` | changed | types only: it reads plan nodes whose target is a bucket name |

To look at it: `git switch feature/typed-adapter`, then
`pnpm typecheck` and `pnpm test`. The change of this part by itself is
`git show 0403eaf`.

## The two parts

```
 part 2   typed-walk-bound.ts       createTypedGraphAdapter
          (needs Jotai)
                │
                │ calls normalizeTyped and denormalizeTyped as they are,
                │ and asks every step four things more (below)
                ▼
 part 1   typed-walk.ts             schema, listOf, entityWithSelf,
          (no Jotai, no adapter)     normalizeTyped, denormalizeTyped
```

The arrow goes one way. Part 1 knows nothing of part 2.

## What it looks like

```ts
const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  comments: listOf(comment),
  meta: schema<Meta>().object({ editors: listOf(user) })
});

const bound = createTypedGraphAdapter({ store, root: listOf(post) });

const { result, entities, resultAtom } = bound.ingest(posts);

const posts = bound.graph.query.bucket('posts');
posts.entityRecord('p1')?.meta.editors;        // string[] | undefined
posts.relationIdList('p1', 'meta.editors');    // ['u1', 'u2']
posts.relationIdList('p1', 'tags');            // refused: not a list relation
bound.graph.query.bucket('drafts');            // refused: not a bucket

const back: Post[] = bound.denormalize(result, entities);

// Every relation as an atom, typed from the steps.
const linked = store.get(bound.graph.selectors.linkedEntityAtom('posts', 'p1'));
linked?.author;                                // the atom of users/u1
linked?.comments;                              // one atom, for the list
```

The schemas are the ones of part 1, unchanged. The adapter is today's own
runtime (`buildGraphAdapterWithIngest`), so the store, the atoms and the
selectors are the library's. Only the binding to the schema is new.

## Where the adapter picks up the walk

The adapter uses two things of part 1 exactly as they are:

```ts
const normalize = (value: P['out']) => normalizeTyped(value, root);

const denormalize = (value: P['in'], entities: Needs): P['out'] =>
  denormalizeTyped(value, root, entities);
```

It needs seven things from a schema. Three of them a step of part 1
already has. Four it does not, and this part adds them to the walk file.
The last two are for the linked read:

| The adapter needs | Today | On typed steps | From |
| --- | --- | --- | --- |
| the type of the result | worked out from the schema | `P['in']` | part 1 |
| the entity type of each bucket | worked out from the schema by conditional types | `Needs`, as it stands | part 1 |
| the entity type of each bucket a write hands back | worked out from the schema | the mark `Buckets`: what the step creates | part 1 |
| is this a bucket; which of its fields are lists of entities (run time) | the compiled plan | `describe`, asked of the steps | **added here** |
| the list relation paths of each bucket (types) | worked out from the schema | a second type-only mark on every step, `Paths` | **added here** |
| every relation of a bucket, with its kind and the bucket it leads to (run time) | the compiled plan | `node`, asked of the steps | **added here** |
| the same in the types | worked out from the schema | a third type-only mark on every step, `Links` | **added here** |

The walk itself, `resolve`, `store` and `addBuckets`, is not touched.

### Added 1: a step can describe itself (run time)

The adapter's runtime asks a schema two questions by bucket name: is this
a bucket, and which of its fields are lists of entities. Part 1 has no
answer, because `normalize` and `denormalize` never ask.

Every step gains two functions that need no types. A third, `node`, came
with "Added 3":

```ts
export interface SomeStep {
  /** Notes every bucket this step reaches, with the plan of its relations. */
  describe: (into: Map<string, BucketPlan>, done: Set<object>) => void;
  /** The list relations found at this place, as paths from it. */
  listPaths: (place: 'field' | 'element') => readonly string[];
  /** What stands at this place, as a plan node. */
  node: () => PlanNode<TargetBucket>;
}

export interface Typed<P, Needs, Buckets, Paths, Links> extends SomeStep { … }
```

and one function reads them:

```ts
describeSteps([listOf(post)]).get('posts');   // ['comments', 'meta.editors']
describeSteps([listOf(post)]).get('users');   // []
describeSteps([listOf(post)]).get('drafts');  // undefined
```

At first that was all the adapter's runtime was given. With the linked
read it is given the whole plan of a bucket, of which these list paths are
one half; see "Added 3".

Held against the library: for the same schemas `describeSteps` gives what
the compiled plan gives, bucket by bucket.

A description cannot change later. `describe` reads the relations a
schema copied when it was created (part 1, "A schema is complete when it
is created"), and the adapter asks once, when it is created.

`SomeStep` is also the holder for steps of any type: `user`,
`listOf(post)` and `team` go into one `SomeStep[]`. Through it a schema
can be described, not walked; walking needs the types, and so the generic
form of part 1.

### Added 2: the list paths in the types

`relationIdList('p1', path)` and the relation operations accept only the
list relation paths of their bucket. The types have to know them.

A second mark on every step, of the same kind as `Buckets`:

```ts
export interface Typed<
  P extends Pair,
  Needs,
  Buckets = unknown,
  Paths = unknown,
  Links = unknown
> extends SomeStep {
  readonly BUCKETS_TYPE_ANCHOR?: () => Buckets;
  readonly PATHS_TYPE_ANCHOR?: () => Paths;
  readonly LINKS_TYPE_ANCHOR?: () => Links; // "Added 4"
  …
}
```

For the `post` above it says:

```ts
{ posts: 'comments' | 'meta.editors'; comments: never; users: never }
```

How it is put together:

1. A list of entities states "I am a list relation, at the path of the
   field I stand in": `comments: listOf(comment)` gives `'comments'`.
2. A plain object hands the paths inside it on, with its own field name
   in front: `meta: …object({ editors: listOf(user) })` gives
   `'meta.editors'`.
3. An entity collects the paths of its fields under its bucket name, and
   adds the marks of the steps it reaches.

Two more things carry it, both in the types only: a step's pair says what
it adds as a field (`asField`) and as an element of a list (`asElement`),
next to `in` and `out`.

Nothing sets the mark and nothing reads it at run time. `normalizeTyped`
and `denormalizeTyped` do not look at it.

The adapter's bucket map is tagged with it (`WithRelationPaths<Paths>`).
Its full form is under "Added 4".

### Added 3: a step states all its relations (run time)

The linked read exchanges every relation of an entity for an atom. So it
has to know every relation of a bucket: the single ones too, the ones
inside a list of plain objects too, and for each the bucket it leads to.
The list paths of "Added 1" say none of that.

The engine has this already, as the plan of a schema: a tree of plan
nodes. A step now states the node of its own place:

```
 a step                          its node

 user                            single -> users
 listOf(user)                    list   -> users
 schema<Meta>().object({ … })    fields, one per relation inside
 listOf(schema<Item>().object…)  each, with the node of the element
 listOf(listOf(product))         each, with list -> products inside
```

```ts
// an entity
node: () => ({ kind: 'single', target: { key } })

// a list: a list of entities is one relation, any other list is gone
// through element by element
node: () => {
  const below = element.node();

  return below.kind === 'single'
    ? { kind: 'list', target: below.target }
    : { kind: 'each', element: below };
}

// a plain object
node: () => ({ kind: 'fields', fields: fieldsOf(steps) })
```

`describe` notes both halves for every bucket, and one function reads
them:

```ts
const planned = planSteps([listOf(post)]);

planned.get('posts');
// { fields: [
//     { field: 'author',
//       node: { kind: 'single', target: { key: 'users' } } },
//     { field: 'comments',
//       node: { kind: 'list', target: { key: 'comments' } } },
//     { field: 'meta',
//       node: { kind: 'fields', fields: [
//         { field: 'editors',
//           node: { kind: 'list', target: { key: 'users' } } } ] } }
//   ],
//   listPaths: ['comments', 'meta.editors'] }
planned.get('users');  // { fields: [], listPaths: [] }
planned.get('drafts'); // undefined
```

`describeSteps` stays; it is the list paths of `planSteps`.

That plan is what the adapter's runtime is given:

```ts
const createStepResolver = (roots: readonly SomeStep[]): RelationResolver => {
  const planned = planSteps(roots);

  return bucketKey => planned.get(bucketKey);
};
```

One thing differs from the engine. The plan of a schema names the schema
as the target of a relation; a step has no schema to name, only a bucket.
The adapter needs the bucket name and nothing else. So the plan nodes in
`schema-plan.ts` take their target as a parameter:

| | The plan of a schema | What the adapter asks |
| --- | --- | --- |
| a relation leads to | the schema, `EntitySchemaNode` | `TargetBucket`: `{ key: string }` |
| a node is | `PlanNode` | `PlanNode<TargetBucket>` |
| a bucket has | `EntityPlan` | `BucketPlan`: `fields` and `listPaths` |

A schema has a `key`, so the plan of a schema is a `BucketPlan` as it
stands. The engine's own plan and its walks are not changed.

`node` is asked for when a schema is described, not when a step is
created. An entity that leads back to itself (`entityWithSelf`) is
complete by then.

### Added 4: the links in the types

`linkedEntityAtom('posts', id)` is typed from the schema: `post.author`
as an atom of a user, `post.comments` as an atom of a list of comment
atoms. For that the types have to know every relation of every bucket:
its path, its kind, and the bucket it leads to.

A third mark on every step, `Links`. For the `post` above it says:

```ts
{
  posts:
    | RelationLink<'author', 'single', 'users'>
    | RelationLink<'comments', 'list', 'comments'>
    | RelationLink<'meta.editors', 'list', 'users'>;
  comments: RelationLink<'author', 'single', 'users'>;
  users: never;
}
```

That is the form the type engine gives for the real schemas
(`RelationLinksByBucket`). So the type of a linked entity,
`LinkedEntityOf`, works on it without a change.

How it is put together: a step's pair says what it adds where it stands
(`links`), next to `asField` and `asElement`. A path is written from that
place on, with what joins it in front, so the parts are written one after
the other:

| The step | Adds the path | Kind |
| --- | --- | --- |
| `user` | `''` | single |
| `listOf(user)` | `''` | list |
| `object({ owner: user })` | `'.owner'` | single |
| `listOf(object({ owner: user }))` | `'[].owner'` | single |
| `listOf(listOf(user))` | `'[]'` | list |

An entity writes the field name in front and collects the result under
its bucket name: `meta` and `.editors` give `meta.editors`, `items` and
`[].product` give `items[].product`.

The adapter's bucket map is then made of the three things a step states:

```ts
// Needs: { posts: Dictionary<StoredPost>; users: Dictionary<User>; … }
// Paths: { posts: 'comments' | 'meta.editors'; users: never; … }
// Links: { posts: RelationLink<'author', 'single', 'users'> | …; … }
export type TypedBucketMap<Needs, Paths, Links> = {
  [Key in keyof Needs & string]: EnsureEntityRecord<
    NonNullable<ValueOf<Needs[Key]>>
  >;
} & WithRelationPaths<Paths> &
  WithRelationLinks<Links>;
```

`Paths` and `Links` overlap: a list path is a link of the kind `list`
whose path has no `[]` in it. Both marks are kept for now.

One difference to the real schemas: an entity without relations has the
fields of its declared type, but is not the identical type. Its stored
type is `StoredOf<Product, {}>`, the plain fields joined with no relation
fields, where the real schemas give `Product` itself. It can stand
wherever a `Product` is asked for.

## Held against today's adapter

Same data into `createTypedGraphAdapter` and into today's
`createSchemaBoundGraphAdapter`:

| | Result |
| --- | --- |
| the result, the ids of every bucket, every entity record | equal |
| each list relation kept as a list of its own (`comments`, `meta.editors`) | equal |
| the plan of every bucket: fields, kinds, targets, list paths | equal |
| the linked entity of every post, with every atom in it read | equal |
| the fields of an entity without its lists | equal |
| a list path that is not one (`tags`, `author`) | refused by the compiler, as today |
| a bucket the schema does not have, at run time | `TypeError`, as today |
| a bucket the schema does not have, in the types | refused. Today's schema-bound adapter accepts any name in its types |

The last row is a gain. Today's bucket map is joined with "any string
key" to keep the compiler from running out of depth; with typed steps the
buckets are a plain type and need no such help.

The adapter file holds no cast, no overload, no `any` and no non-null
mark.

Not removed by any of this: the overload on `buildGraphRuntime`
(`src/adapter/core/runtime/build-adapter.ts`). It is where the adapter's
string-keyed store is given the caller's bucket types, whatever the
schemas look like.

## One root only: no registry adapter

The adapter of this part takes one root, as the library's own adapter
does. The library had a second way in, `createRegistryBoundGraphAdapter`,
which took several schemas under names and ingested by name. It was
removed in commit `771a60b`.

A registry adapter on typed steps was built while this was an experiment,
and it worked: every entry handed back exactly the buckets it creates. It
was taken out as well, before this part was committed, and is not in the
history.

What follows from one root: `ingest` takes that root's shape only. An
adapter whose root is a list of posts is not handed a single user
through `ingest`.

## The rule of part 1, on the adapter

Part 1 closes a soft spot with one rule: a step may be seen as needing
more buckets than it does and as creating fewer, never the other way
round, and it can be written through only where it creates everything it
needs. The same rule holds here:

| | Before | Now |
| --- | --- | --- |
| a step seen as needing a bucket nothing creates, as the root of an adapter | compiles | refused |
| a step seen as having more list paths than it has | compiles | refused |
| a step seen as having more links than it has | | refused |

What was done for it in this part:

1. The mark for the list paths stands where a step hands something out
   (`() => Paths`), as the mark `Buckets` does. A view can forget paths,
   never add any.
2. The adapter asks for `Buckets extends Needs`.
3. The mark for the links stands the same way (`() => Links`).

Three tests pin it: such a view is refused as the root of an adapter, and
a step cannot be seen as having more list paths, or more links.

## Measured

26 tests belong to this part: 10 in `typed-walk-adapter.spec.ts`, 15 in
`typed-walk-linked.spec.ts` and one in `typed-walk-proofs.spec.ts`.

On `main`, which has part 1 and 450 tests, the whole suite then has 476.
Both TypeScript versions (7.0.2 and 6.0.3) report no error in any of
its files.

How it came there, stage by stage:

| | `main` then had | Tests of the typed walk | Whole suite | Both type checks |
| --- | --- | --- | --- | --- |
| part 1 alone | 379 tests, at `771a60b` | 35 in four files | 414 | clean |
| part 1 and the first form of part 2 | the same | 46 in five files | 425 | clean |
| the same two, with the linked read on `main` | 415 tests | 46 in five files | 461 | one error: the linked read asks for the whole plan |
| part 1 and part 2 as they are | 415 tests | 61 in six files | 476 | clean |

Checked on the last stage:

1. Ten wrong expectations were planted in the type tests, one at a time.
   Both compilers reported each.
2. Six faults were put into the walk, one at a time: a list that never
   says `list`, a wrong target in each of the two kinds of entity, a
   plain object without fields, an entity without fields, and the
   relations that lead back left out. The tests caught each.

## Not tried

- the adapter's debug functions on a typed adapter
- the consumer app on top of it

## Where it stands

The adapter can stand on typed steps, with no cast and no overload in its
binding, and the linked read works on it as it does on the real schemas.

It asks four things of a step that the walk alone does not need: that a
step can describe itself and states its list paths in the types, and, for
the linked read, that it names all its relations, at run time and in the
types. All four are additions; nothing of part 1 is changed in what it
does.

One change reaches into a file of the engine: the plan nodes in
`schema-plan.ts` take their target as a parameter. With that the walk
file imports types from the engine's plan. It imports no code from it.
