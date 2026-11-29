# The adapter on the typed walk: the second part

State on 2026-11-29. It began as an experiment and is now two features,
each committed on a branch of its own: `feature/typed-walk` for part 1
and, created from it, `feature/typed-walk-adapter` for part 2. Both stand
beside today's engine. Nothing of the engine is replaced, and nothing is
exported from the package. Whether the typed walk ever replaces the
engine is not decided.

The typed walk is kept in two parts that build on each other:

| Part | Document | Branch | Commit | What |
| --- | --- | --- | --- | --- |
| 1 | `typed-walk-1-standalone.md` | `feature/typed-walk` | `b86a616` | `normalize` and `denormalize` on typed steps. No store, no adapter, no Jotai |
| 2 | this file | `feature/typed-walk-adapter` | `6885ff0` | the adapter on top of part 1 |

This part needs part 1: it changes two files that part 1 adds, and its
branch was created from the branch of part 1. What a typed step is, how
schemas are written and why the walk needs no cast is in part 1 and is
not repeated here.

The code of this part adds two files and changes three:

| File | | What |
| --- | --- | --- |
| `src/adapter/core/typed-walk-bound.ts` | new | the adapter on top of typed steps |
| `src/tests/adapter/typed-walk-adapter.spec.ts` | new | the adapter, held against today's adapter |
| `src/normalizer/typed-walk.ts` | changed | what the adapter asks of a step, added to the walk of part 1. See "Where the adapter picks up the walk" |
| `src/tests/normalizer/typed-walk-proofs.spec.ts` | changed | one test more: steps of any type are held in one list and described |
| `src/adapter/common/schema-relations.ts` | changed | one line of an existing file: `RelationResolver` hands back the list paths of a bucket, not the whole plan. The adapter reads nothing else from it |

To look at it: `git switch feature/typed-walk-adapter`, then
`pnpm typecheck` and `pnpm test`. That branch holds both parts. The
change of this part by itself is `git show 6885ff0`.

## The two parts

```
 part 2   typed-walk-bound.ts       createTypedGraphAdapter
          (needs Jotai)
                │
                │ calls normalizeTyped and denormalizeTyped as they are,
                │ and asks every step two things more (below)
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

It needs five things from a schema. Three of them a step of part 1
already has. Two it does not, and this part adds them to the walk file:

| The adapter needs | Today | On typed steps | From |
| --- | --- | --- | --- |
| the type of the result | worked out from the schema | `P['in']` | part 1 |
| the entity type of each bucket | worked out from the schema by conditional types | `Needs`, as it stands | part 1 |
| the entity type of each bucket a write hands back | worked out from the schema | the mark `Buckets`: what the step creates | part 1 |
| is this a bucket; which of its fields are lists of entities (run time) | the compiled plan | `describe`, asked of the steps | **added here** |
| the list relation paths of each bucket (types) | worked out from the schema | a second type-only mark on every step, `Paths` | **added here** |

The walk itself, `resolve`, `store` and `addBuckets`, is not touched.

### Added 1: a step can describe itself (run time)

The adapter's runtime asks a schema two questions by bucket name: is this
a bucket, and which of its fields are lists of entities. Part 1 has no
answer, because `normalize` and `denormalize` never ask.

Every step gains two functions that need no types:

```ts
export interface SomeStep {
  /** Notes every bucket this step reaches, with its list relation paths. */
  describe: (into: Map<string, readonly string[]>, done: Set<object>) => void;
  /** The list relations found at this place, as paths from it. */
  listPaths: (place: 'field' | 'element') => readonly string[];
}

export interface Typed<P, Needs, Buckets, Paths> extends SomeStep { … }
```

and one function reads them:

```ts
describeSteps([listOf(post)]).get('posts');   // ['comments', 'meta.editors']
describeSteps([listOf(post)]).get('users');   // []
describeSteps([listOf(post)]).get('drafts');  // undefined
```

That is all the adapter's runtime is given:

```ts
const createStepResolver = (roots: readonly SomeStep[]): RelationResolver => {
  const described = describeSteps(roots);

  return bucketKey => {
    const listPaths = described.get(bucketKey);
    return listPaths === undefined ? undefined : { listPaths };
  };
};
```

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
export interface Typed<P extends Pair, Needs, Buckets = unknown, Paths = unknown>
  extends SomeStep {
  readonly BUCKETS_TYPE_ANCHOR?: () => Buckets;
  readonly PATHS_TYPE_ANCHOR?: () => Paths;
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

The adapter's bucket map is then made of the two things a step states:

```ts
// Needs: { posts: Dictionary<StoredPost>; users: Dictionary<User>; … }
// Paths: { posts: 'comments' | 'meta.editors'; users: never; … }
export type TypedBucketMap<Needs, Paths> = {
  [Key in keyof Needs & string]: EnsureEntityRecord<
    NonNullable<ValueOf<Needs[Key]>>
  >;
} & WithRelationPaths<Paths>;
```

## Held against today's adapter

Same data into `createTypedGraphAdapter` and into today's
`createSchemaBoundGraphAdapter`:

| | Result |
| --- | --- |
| the result, the ids of every bucket, every entity record | equal |
| each list relation kept as a list of its own (`comments`, `meta.editors`) | equal |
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

What was done for it in this part:

1. The mark for the list paths stands where a step hands something out
   (`() => Paths`), as the mark `Buckets` does. A view can forget paths,
   never add any.
2. The adapter asks for `Buckets extends Needs`.

Two tests pin it: such a view is refused as the root of an adapter, and a
step cannot be seen as having more list paths.

## Measured

11 tests belong to this part: 10 in `typed-walk-adapter.spec.ts` and one
in `typed-walk-proofs.spec.ts`.

On `main` at `771a60b`, which has 379 tests:

| | Tests of the typed walk | Whole suite |
| --- | --- | --- |
| part 1 alone | 35 in four files | 414 |
| part 1 and part 2 | 46 in five files | 425 |

Both TypeScript versions (7.0.2 and 6.0.3) report no error in any of
its files, at either stage.

## Not tried

- the adapter's debug functions on a typed adapter
- the consumer app on top of it

## Where it stands

The adapter can stand on typed steps, with no cast and no overload in its
binding. It asks two things of a step that the walk alone does not need:
that a step can describe itself, and that it states its list paths in the
types. Both are additions; nothing of part 1 is changed in what it does.
