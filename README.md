# Normalizer Core + Jotai Adapter

External implementation that keeps normalizer logic framework-agnostic and
exposes a typed graph adapter on top of Jotai.

## Structure

- `src/normalizer`: normalizer core baseline.
- `src/merge-v2`: merge policy implementation.
- `src/adapter/core`: stable public graph-adapter API.
- `src/adapter/common`: internal graph runtime helpers.
- `src/tests`: normalizer, merge-v2, adapter, and reactivity tests.

## Public API shape

An adapter is always created from a schema:

- `createSchemaBoundGraphAdapter({ store, schema, options? })`
- `createRegistryBoundGraphAdapter({ store, registry, rootKey, options? })`

Both return the normalizer functions for that schema (`normalize`,
`denormalize`, `ingest`, `ingestNormalized`, `relationsOf`) and `graph`, one
stable handle:

- `ingest.normalized(payload)`
- `query.bucket(bucketKey).entityRecord(id)`
- `query.bucket(bucketKey).relationIdList(id, relationPath)`
- `query.bucket(bucketKey).idList()`
- `query.result()`
- `selectors.*Atom(...)`
- `crud.*` (`create`, `read`, `update`, `upsert`, `remove`)
- `relationOps.*` (`appendIds`, `prependIds`, `removeIds`, `replaceIds`)
- `debug.*` diagnostics utilities

### RelationOps Contract

`relationOps` methods return `boolean`:

- `true`: operation executed against an existing target entity.
- `false`: no-op because target entity is missing (or `ids` is empty for
  `appendIds`/`prependIds`/`removeIds`).

This is intentional: relation ops never create placeholder entities.

## Which fields are relations

The schema an adapter is bound to decides which fields of an entity refer to
other entities. A field is a list relation only if the schema declares it as a
list of entities. Nothing is read off the data.

```ts
const post = schema<Post>().entity('posts', {
  author: user, // single relation
  comments: [comment] // list relation
});

const bound = createSchemaBoundGraphAdapter({ store, schema: [post] });

bound.relationsOf('posts');
// [
//   { path: 'author',   kind: 'single', target: 'users' },
//   { path: 'comments', kind: 'list',   target: 'comments' }
// ]
```

- A field the schema does not name, such as `tags: string[]`, is plain data.
  It is stored as it comes in and never tracked as a relation.
- `relationOps` on a field that is not a declared list relation is a no-op and
  returns `false`; reading its relation ids returns `[]`.
- Relations added later with `define()` are picked up; nothing is cached.

Known limit: single relations are reported by `relationsOf` but have no
selector or mutation API of their own.

## Ids are strings

Every entity id is a string. A bucket stores its entities under their ids as
object keys, and the merge engine and the adapter work with string ids only.

- `schema<T>()` does not compile for a data type whose `id` is not a string,
  such as `schema<{ id: number }>()`.
- `normalize` throws a `TypeError` for an entity whose `id` is present but not
  a string. This catches data the compiler does not check, such as parsed
  JSON.

Convert numeric ids to strings before normalizing.

## Keep the schema's inferred type

Every result type (`normalize`, `denormalize`, bound adapters) is computed
from the **type** of the schema you pass in. Let TypeScript infer that type
and the results are precise:

```ts
const post = schema<Post>().entity('posts', {
  author: user,
  comments: [comment]
});

const { result, entities } = normalize(posts, [post]);
// result               => string[]
// entities.posts['p1'] => { id: string; title: string; author: string; comments: string[] } | undefined

denormalize(result, [post], entities);
// => Post[]
```

Typing a schema as the general `SchemaNode` throws that information away. The
code runs exactly the same, but the compiler only knows "some schema":

```ts
import type { SchemaNode } from 'normalizer-core-jotai-adapter';

// The parameter is typed `SchemaNode`, so the specific type is lost here.
const load = (wide: SchemaNode) => normalize(posts, wide);

const normalized = load([post]);
// normalized.result   => EntityId | object | undefined
// normalized.entities => Entities (some buckets of some objects)
```

- With a widened schema `denormalize` returns `object`, and a bound adapter
  accepts every bucket key and relation path at compile time. Undeclared
  relation paths are still refused at runtime.
- Widening is one-way. The specific type cannot be recovered from a
  `SchemaNode`; use the original variable instead.
- A helper of your own that takes a schema should be generic so the type
  passes through: `<S extends SchemaNode>(schema: S) => ...`, not
  `(schema: SchemaNode) => ...`.

The test suite contains three helpers that widen a schema on purpose
(`normalizeWith`, `createRuntimeOnlyBoundAdapter`, `createSeedGraphAdapter`),
to check this case and to drive table-based tests. They are test code, not
library API, and not a pattern for application code.

## Interfaces and type aliases

In a few places an object type declared as an `interface` is rejected where
the same shape declared as a `type` is accepted. This is a TypeScript rule
about index signatures, not a choice of this library. Where it applies, why,
and what to do:
[docs/issues/interfaces-rejected-by-index-signatures.md](docs/issues/interfaces-rejected-by-index-signatures.md).

## One binding point rule

Bind one adapter runtime per app store and pass that bound handle down through
your feature boundary. Do not create adapter instances ad-hoc in leaf modules.

Recommended pattern:

1. App integration layer creates the bound adapter once for its store.
2. Feature operations/orchestrators call into that bound adapter.
3. UI consumes selectors from that same bound handle.

## Tiny usage example

```ts
import { createStore } from 'jotai/vanilla';
import { schema } from 'normalizer-core-jotai-adapter';
import { createSchemaBoundGraphAdapter } from 'normalizer-core-jotai-adapter/adapter';

type Comment = { id: string; body: string };
type Post = { id: string; title: string; comments: Comment[] };

const comment = schema<Comment>().entity('comments');
const post = schema<Post>().entity('posts', { comments: [comment] });

const store = createStore();
const { graph, ingest } = createSchemaBoundGraphAdapter({
  store,
  schema: [post]
});

ingest([
  {
    id: 'p1',
    title: 'Post 1',
    comments: [
      { id: 'c1', body: 'first' },
      { id: 'c2', body: 'second' }
    ]
  }
]);

graph.crud.create({
  bucketKey: 'comments',
  id: 'c3',
  entity: { body: 'third' }
});

graph.relationOps.removeIds({
  bucketKey: 'posts',
  id: 'p1',
  relationPath: 'comments',
  ids: ['c1']
});

graph.relationOps.appendIds({
  bucketKey: 'posts',
  id: 'p1',
  relationPath: 'comments',
  ids: ['c2', 'c3']
});

graph.crud.update({
  bucketKey: 'posts',
  id: 'p1',
  partial: { title: 'Post 1 (updated)' }
});

const result = graph.query.result();
const stored = store.get(graph.selectors.entityAtom('posts', 'p1'));

// result => ['p1']
// stored => { id: 'p1', title: 'Post 1 (updated)', comments: ['c2', 'c3'] }
```

## Migration note (legacy API -> stable handle)

- `createGraphAdapterRuntime(store)` and `createGraphAdapter(store)` ->
  `createSchemaBoundGraphAdapter({ store, schema })`; the handle is its `graph`.
  An adapter can no longer be created without a schema.
- `adapter.ingestNormalizedPayload(payload)` -> `adapter.ingest.normalized(payload)`
- `adapter.readEntity(...)` -> `adapter.query.bucket(bucketKey).entityRecord(id)`
- `adapter.readRelationIds(...)` -> `adapter.query.bucket(bucketKey).relationIdList(id, relationPath)`
- `adapter.bucket ids` -> `adapter.query.bucket(bucketKey).idList()`
- relation writes:
  - generic ops -> `adapter.relationOps.appendIds/prependIds/removeIds/replaceIds`
  - CRUD-style helpers -> `adapter.crud.addRelationIds/removeRelationIds`
- entity writes:
  - `adapter.applyEntityMergePatch(...)` -> `adapter.crud.update(...)` / `adapter.crud.upsert(...)`
  - `adapter.deleteEntity(...)` -> `adapter.crud.remove(...)`

## Scripts

- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
