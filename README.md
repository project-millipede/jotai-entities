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

`createGraphAdapter(store, options?)` returns one stable handle:

- `ingest.normalized(payload)`
- `query.bucket(bucketKey).entityRecord(id)`
- `query.bucket(bucketKey).relationIdList(id, relationPath)`
- `query.bucket(bucketKey).idList()`
- `query.result()`
- `selectors.*Atom(...)`
- `crud.*` (`create`, `read`, `update`, `upsert`, `remove`,
  `addRelationIds`, `removeRelationIds`, `readRelationIds`)
- `relationOps.*` (`appendIds`, `prependIds`, `removeIds`, `replaceIds`)
- `debug.*` diagnostics utilities

### RelationOps Contract

`relationOps` methods return `boolean`:

- `true`: operation executed against an existing target entity.
- `false`: no-op because target entity is missing (or `ids` is empty for
  `appendIds`/`prependIds`/`removeIds`).

This is intentional: relation ops never create placeholder entities.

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
import { createGraphAdapter } from 'normalizer-core-jotai-adapter/adapter';

const store = createStore();
const graph = createGraphAdapter(store);

graph.ingest.normalized({
  entities: {
    posts: {
      p1: { id: 'p1', title: 'Post 1', comments: ['c1', 'c2'] }
    },
    comments: {
      c1: { id: 'c1', body: 'first' },
      c2: { id: 'c2', body: 'second' },
      c3: { id: 'c3', body: 'third' }
    }
  },
  result: 'p1'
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
const post = store.get(graph.selectors.entityAtom('posts', 'p1'));

// result => 'p1'
// post   => { id: 'p1', title: 'Post 1 (updated)', comments: ['c2', 'c3'] }
```

## Migration note (legacy API -> stable handle)

- `createGraphAdapterRuntime(store)` -> `createGraphAdapter(store)`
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
