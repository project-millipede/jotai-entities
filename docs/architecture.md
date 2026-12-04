# Architecture

How the library is built: its layers, the port between its rules and the
store, and what it does with Jotai. You do not need this to use the library;
the [README](../README.md) covers that.

![A write goes down: your code calls the adapter handle, which checks the input and calls the graph rules. The rules use the schema and the merge function of layer 1 and know no store; they reach the store through a port called GraphStore. The Jotai store binding implements the port and performs one Jotai write per call. The data lives in atoms inside the Jotai store. A read does not go through the library: selectors are derived atoms that read the data atoms, and components subscribe to them with the hooks of Jotai.](images/architecture-layers.svg)

Two things in this picture carry the design:

1. **The rules know no Jotai.** Everything that decides something (what an
   id is, which fields are relations, how two versions of an entity merge)
   is written against six functions, the store port. Jotai is one
   implementation of that port.
2. **The library is not in the read path.** A component subscribes to the
   Jotai store through Jotai's own hooks. The library hands out the atoms
   and is the only writer of their values.

## Contents

- [The layers](#the-layers)
- [The schema plan](#the-schema-plan)
- [The store port](#the-store-port)
- [The Jotai side: data atoms](#the-jotai-side-data-atoms)
- [The Jotai side: writing](#the-jotai-side-writing)
- [The Jotai side: reading](#the-jotai-side-reading)
- [The linked read](#the-linked-read)
- [A write, followed through](#a-write-followed-through)
- [What adding an entity costs](#what-adding-an-entity-costs)
- [Memory](#memory)
- [Input rules](#input-rules)

## The layers

A layer may use the layers above it in this table, and nothing below it.

| Layer | Owns | Must not know | Where |
| --- | --- | --- | --- |
| 1. Schema and normalizer | schemas and their plans, nested to flat and back, the merge function | stores | `src/normalizer`, `src/merge-v2` |
| 2. Graph rules | every rule: ids, relations, merging, what `ingest`, `crud` and `relationOps` mean | Jotai, atoms, any store library | `src/adapter/common` |
| 3. Store binding (Jotai) | keeping values in atoms, handing atoms out | schema, relations, merging | `src/adapter/common`, `src/adapter/core` |

On top sits the public entry, `src/adapter/core`, which puts the three
together.

### Layer 2, the graph rules, file by file

| File | What it holds |
| --- | --- |
| `normalizer-core-adapter.ts` | the four write rules: `ingestNormalizedPayload`, `applyEntityMergePatch`, `applyRelationOps`, `deleteEntityPatch` |
| `entity-store.ts` | taking an entity apart into fields and lists (`splitEntityRecord`) and joining it again (`overlayRelations`) |
| `input-rules.ts` | the checks that throw: known bucket, id equals key, declared lists hold string ids |
| `schema-relations.ts` | the plan of a bucket, looked up by its name: which fields are relations, of which kind, and where each leads |
| `crud-utils.ts` | the `crud` functions and the types of their input |
| `relation-store.ts` | applying an operation (append, prepend, remove, replace) to a list of ids |
| `store-port.ts` | the port: the only thing these files know of a store |

None of these files imports Jotai. They receive one object, the write
context, and work through it:

```ts
type GraphWriteContext = {
  store: GraphStore; // the port
  relationResolver; // the plan of a bucket, from the schema
  options;
};
```

### Layer 3, the Jotai binding, file by file

| File | What it holds |
| --- | --- |
| `common/atom-graph-registry.ts` | the shapes of the data atoms, and the two atoms an adapter owns |
| `common/jotai-graph-store.ts` | the write side: the port, implemented with Jotai write atoms |
| `core/selectors.ts` | the read side: the selector of every stored piece, as a derived atom |
| `core/linked-selectors.ts` | the linked read: an entity with its relations as atoms, derived from those selectors and the plan |
| `core/cache.ts` | remembers selector atoms, weakly, so the same piece gives the same atom |

### The public entry

`createGraphAdapter` (`core/graph-adapter.ts`) is what a caller uses. It
makes no adapter itself: it looks at the notation of the schema and calls
the function of that notation, `createSchemaBoundGraphAdapter` for the
literal notation and `createTypedGraphAdapter` for the builder notation.

`createSchemaBoundGraphAdapter` (`core/schema-bound.ts`) compiles the plan
of its schema, which locks the schema (see
[The schema plan](#the-schema-plan)), and calls
`buildGraphAdapterWithIngest` (`core/runtime/build-adapter.ts`), which puts
an adapter together in this order:

1. `createAdapterRegistry()`: the two atoms the adapter owns.
2. `createJotaiGraphStore(store, registry)`: the port, for this Jotai store.
3. The write context from the port and the plan.
4. The selectors: `createGraphSelectors(registry)` for the stored pieces,
   and `createLinkedSelectors` on top of them, with the plan.
5. The functions of the handle (`core/runtime/api`): `crud`, `relationOps`,
   `query`. Each checks its input and then calls a rule with the
   write context. The ingest function is made here too; it is not on the
   handle, the adapter hands it out as `ingestPayload`.

A second entry, `createTypedGraphAdapter` (`core/typed-walk-bound.ts`), puts
the same runtime around the schemas of the builder notation. It is exported
from `jotai-entities/adapter`, and the notation's `schema` and `listOf` from
`jotai-entities/builder`: [plans/typed-walk-2-adapter.md](plans/typed-walk-2-adapter.md).

### Where the separation is not complete yet

- The rule files and the Jotai files share the folder `src/adapter/common`.
  The separation is by file, not by folder.
- `common/types.ts` holds the type of the Jotai store next to the rule
  types, and the types of a linked entity, which use Jotai's `Atom`.
- `core/selectors.ts` uses one rule helper, `overlayRelations`, to join an
  entity's fields with its lists.

## The schema plan

Which fields of an entity are relations is worked out once per schema, and
kept on it as its plan (`normalizer/schema-plan.ts`). Everything that needs
to know reads that one plan: `normalize` and `denormalize` walk along it,
and the adapter looks it up by bucket name.

| A plan holds | What it is | Who reads it |
| --- | --- | --- |
| `fields` | the relations as a tree, each with its kind and the schema it leads to | the walks, and the linked read |
| `listPaths` | the paths of the list relations that are reached through fields only | the write rules and the relation operations |
| `slots` | the same relations as a flat list | the check of a late `define` |

1. **It is compiled at the first use of a schema.** Creating an adapter is a
   first use. So is the first `normalize` or `denormalize`.
2. **The first use locks the schema.** From then on a `define` that would
   change a relation throws. So a plan never has to be compiled a second
   time, and what the adapter was told stays right.

When, why, and what the lock protects:
[first-use-and-locking.md](first-use-and-locking.md).

## The store port

Everything the rules need from a store (`store-port.ts`):

```ts
type GraphStore = {
  readEntity(bucketKey, id): EntityRecord | undefined; // the fields
  readEntityLists(bucketKey, id): EntityLists | undefined; // path → ids
  writeEntities(bucketKey, entities: EntityWrite[]): void;
  removeEntity(bucketKey, id): boolean;
  readResult(): unknown;
  writeResult(result): void;
};

type EntityWrite = {
  id: string;
  fields: EntityRecord; // the entity without its lists
  lists: EntityLists; // one list of ids per list relation
};
```

The port speaks of buckets, ids, fields and lists. It does not speak of
atoms, subscriptions or notifications.

One rule carries the promise "nothing re-renders for nothing", and it is
split between the two sides of the port:

| Side | Its half of the rule |
| --- | --- |
| The rules | hand over a piece that is equal to the stored one with **the reference it was read with** |
| A binding | replace a stored value only when it is handed **a different reference** |

So the rules compare by content, once, and the binding and everything above
it (Jotai, React) can compare by reference.

## The Jotai side: data atoms

The data lives in atoms inside the Jotai store, and nowhere else. There is
no table of atoms outside the store.

```
bucketsAtom                       Map<bucket, bucket atom>          one per adapter
  └─ bucket atom  'posts'         Map<id, { fieldsAtom, listsAtom }> one per bucket
       └─ 'p1'
            ├─ fieldsAtom         { id: 'p1', title: 'Hello world', author: 'u1' }
            └─ listsAtom          Map<path, list atom>
                 └─ 'comments'    ['c1', 'c2']

rootResultAtom                    the result of the last ingest      one per adapter
```

The adapter itself holds two atoms, `bucketsAtom` and `rootResultAtom`
(`AdapterRegistry`). Every other atom is a value inside another atom.

![The normalized data of the example, and which parts of it are an atom: one root atom, a bucket atom per bucket, a fields atom per entity and a list atom per list.](images/normalized-data-and-atoms.svg)

(The picture leaves out the `listsAtom`, the small atom between an entity
and its list atoms.)

What follows from this layout:

- **An entity is kept as pieces.** Its fields are one atom, each list of ids
  is one atom. The whole entity is not stored; `entityAtom` derives it.
- **The order of a bucket's ids is the order of its map.**
- **Changing an entity touches only that entity's own atoms.** Adding or
  removing an entity puts a new map into the bucket's atom.
- **A removed entity is unreachable.** Out of its bucket's map, and read by
  nobody, its atoms are collected with their values.

## The Jotai side: writing

`jotai-graph-store.ts` implements the port. Each write function of the port
is one Jotai write atom:

| Port function | Jotai | What it sets |
| --- | --- | --- |
| `writeEntities` | `store.set(writeEntitiesAtom, …)` | per entity: its `fieldsAtom`, the list atoms whose list changed, its `listsAtom` when a list appears or goes; once per call: the bucket atom, when an entity is new; `bucketsAtom`, when the bucket is new |
| `removeEntity` | `store.set(removeEntityAtom, …)` | the bucket atom; `bucketsAtom`, when the bucket is now empty |
| `writeResult` | `store.set(rootResultAtom, …)` | `rootResultAtom` |

Three things this code does on purpose:

1. **One call is one write atom.** Jotai notifies readers when a write atom
   has finished, not after every `set` inside it. Measured in Jotai 3.0.2:
   an entity's fields and its list stored with two separate `store.set`
   calls notify a reader of the whole entity twice, and show it the new
   fields next to the old list in between. Inside one write atom the reader
   is notified once.
2. **A bucket's map is copied once per call.** An `ingest` of 1,000 new
   posts replaces the map of `posts` one time, not 1,000 times.
3. **A data atom is created empty and then set.** A Jotai atom keeps its
   initial value for as long as the atom lives. Created with its data, it
   would hold on to the first version of an entity through every later
   update.

## The Jotai side: reading

Every selector is a derived atom (`core/selectors.ts`). Two small derived
atoms do the looking up, and every selector is built on them:

```
bucketsAtom ──▶ bucketRefAtom(bucket) ──▶ bucket atom ──▶ entityRefAtom(bucket, id)
                                                                 │
                         ┌───────────────────────────────────────┤
                         ▼                                       ▼
                    fieldsAtom                               listsAtom ──▶ list atom
                         │                                       │              │
                         ▼                                       ▼              ▼
                  entityFieldsAtom                  relationPathListAtom   relationIdListAtom
                         └───────────────────┬──────────────────────────────────┘
                                             ▼
                                         entityAtom      (fields and lists, joined)
```

| Selector | Reads |
| --- | --- |
| `entityFieldsAtom(bucket, id)` | the entity's `fieldsAtom` |
| `linkedEntityAtom(bucket, id)` | selectors, not data atoms: see [The linked read](#the-linked-read) |
| `relationIdListAtom(bucket, id, path)` | one list atom |
| `relationPathListAtom(bucket, id)` | the keys of the entity's `listsAtom` |
| `entityAtom(bucket, id)` | the `fieldsAtom` and every list atom, joined |
| `orderAtom(bucket)`, `sizeAtom(bucket)` | the keys and the size of the bucket's map |
| `bucketKeysAtom` | the keys of `bucketsAtom` |
| `resultAtom` | `rootResultAtom` |

Why the two look-up atoms matter: a derived atom that computes the same
value as before stops there. Jotai compares with `Object.is` and does not
run or notify anything that depends on it. When a post is added, the bucket
atom of `posts` gets a new map and every mounted `entityRefAtom` of `posts`
runs again. For every post that was there, it finds the same pair of atoms
as before, and nothing behind it runs.

What a write sets, and who hears of it:

| Write | Atoms that get a new value | Selectors that are notified |
| --- | --- | --- |
| a field of `p1` changes | `fieldsAtom` of `p1` | `entityFieldsAtom`, `entityAtom` and `linkedEntityAtom` of `p1` |
| an id is appended to `p1.comments` | that list atom | `relationIdListAtom` of that list, `entityAtom` of `p1`, the linked atom of that list |
| the author of `p1` is renamed | `fieldsAtom` of the author | the selectors of the author; none of `p1` |
| `p3` is added | the atoms of `p3`, the bucket atom of `posts` | `orderAtom` and `sizeAtom` of `posts`, and readers that waited for `p3` |
| the first entity of a new bucket | also `bucketsAtom` | also `bucketKeysAtom` |
| a write equal to what is stored | none: the rules do not call the port | none |

### The same piece gives the same atom

Jotai's hooks tie their state to the atom object, so asking twice for the
same piece has to give the same atom. `core/cache.ts` remembers each
selector atom under its parts (bucket, id, path), in nested maps, so two
different pieces can never share an entry.

It remembers them weakly (`WeakRef`). A derived atom that is kept but not
read holds the last value it computed; a strong cache would keep the record
of a removed entity alive through its selector. As long as somebody holds
the atom (a variable, a mounted component, an atom derived from it), asking
again gives the same one. Once nobody does, it is collected, and its entry
is removed. Asking again then creates a new atom that reads the store like
the first, so this can never show stale data.

## The linked read

`linkedEntityAtom(bucket, id)` (`core/linked-selectors.ts`) is one more
derived atom. Its value is the entity as it is stored, with every relation
exchanged for an atom: a view of the entity. It stores nothing.

![On the left three things the linked entity atom reads: the atom of the fields of the entity, the atom of the paths of its lists, and the plan of its bucket. In the middle the linked entity atom itself: the entity as it is stored, with each relation exchanged for an atom. On the right two things it holds and does not read: for a single relation the linked entity atom of the related entity, and for a list relation the atom of that list. The atom of a list reads the atom of the ids of that list, and its value is the linked entity atom of every id.](images/linked-read.svg)

| It reads | To know |
| --- | --- |
| `entityFieldsAtom` of the entity | its fields, with the ids of its single relations |
| `relationPathListAtom` of the entity | which lists the entity keeps |
| the plan of the bucket | which fields are relations, and to which bucket each leads |

What it does not read is the point: the entity a relation leads to. That
entity is handed out as its own `linkedEntityAtom`, and holding an atom is
not reading it. So a change of the related entity tells the readers of that
entity, and not the reader of this one.

A list relation is one atom more. Its value is the list of the atoms of its
entities, and it reads the `relationIdListAtom` of that list. Both kinds of
atom are remembered weakly, like every selector atom.

Why a relation can be an atom, with two pictures:
[two-ways-to-read.md](two-ways-to-read.md).

## A write, followed through

`graph.crud.update({ bucketKey: 'users', id: 'u1', partial: { name: 'Ada L.' } })`:

| Step | Where | What happens |
| --- | --- | --- |
| 1 | entry, `core/runtime/api/crud.ts` | the bucket is one the schema describes, the id is a non-empty string; otherwise a `TypeError` |
| 2 | rules, `applyEntityMergePatch` | reads the stored fields and lists of `u1` through the port and joins them into one record |
| 3 | rules, layer 1's `mergeEntityRecord` | merges the partial into the record: later value wins |
| 4 | rules, `splitEntityRecord` and `planEntityWrite` | takes the result apart into fields and lists; a piece equal to the stored one keeps the stored reference; if every piece is equal, the port is not called and the write ends here |
| 5 | port, `writeEntities('users', [ … ])` | one call with the pieces of `u1` |
| 6 | Jotai binding | one write atom: `fieldsAtom` of `u1` gets the new record; nothing else is set |
| 7 | Jotai | `entityFieldsAtom` and `entityAtom` of `u1` compute a new value; their subscribers are notified |
| 8 | React | the components that read those atoms render |

Steps 1 to 5 know nothing of Jotai. Steps 7 and 8 do not involve the
library.

## What adding an entity costs

A selector that reads one entity finds it through the bucket's map. When
that map is replaced, every mounted `entityRefAtom` of the bucket runs
again. Its value is the same for every other entity, so nothing behind it
runs and nobody is notified; the time goes into the look-ups.

Measured with one mounted reader per stored post:

| Mounted readers | One add | 1,000 adds one by one | 1,000 adds in one ingest |
| --- | --- | --- | --- |
| 1,000 | 2.5 ms | 2.1 s | 7 ms |
| 10,000 | 33 ms | 29.5 s | 40 ms |

This is the price of the store being the only place the atoms live. An
`ingest` stores a bucket in one write and pays it once.

## Memory

- **A removed entity is released.** Measured: 10,000 posts of about 1 KB
  stored, each read once, then all removed, leave 2.6 MB in use.
- **A selector atom is remembered weakly**, see
  [above](#the-same-piece-gives-the-same-atom).
- **A data atom is created empty and then set**, see
  [writing](#the-jotai-side-writing).

## Input rules

Every entry point checks its input before anything is read or written, and
throws a `TypeError` for input that breaks a rule. An ingest payload is
checked as a whole first, so a faulty payload stores nothing. The rules and
their messages are listed in the [README](../README.md#errors).

Two things are still passed over without an error:

- a bucket or an entity in a payload that is not a plain object is skipped;
- the value of a single relation is not checked.
