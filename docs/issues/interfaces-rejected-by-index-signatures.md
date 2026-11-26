# Interfaces rejected where type aliases are accepted

In a few places an object type written as an `interface` is rejected where
the same shape written as a `type` is accepted:

```ts
// Rejected in the places below:
interface PostRecordInterface {
  id: string;
  title: string;
}

// Accepted:
type PostRecordAlias = { id: string; title: string };
```

## Where it applies

Every place where the library checks a value or a type
against an index signature (`{ [key: string]: … }`), and only when the value's
variable or type is declared with `interface`:

| Place                                                                                 | Checked against                                         |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| A schema object passed to `normalize`, `denormalize`, `createSchemaBoundGraphAdapter` | `SchemaNode` (its object form has `[field: string]: …`) |
| A definition passed to `entity()` or `define()`                                       | `EntityDefinition` (an `ObjectSchemaNode`)              |
| The registry passed to `createRegistryBoundGraphAdapter`                              | `Record<string, EntitySchemaNode>`                      |
| A bucket map given to an adapter type, such as `GraphAdapterHandle<TBuckets>`         | `Record<string, Record<string, unknown>>`               |
| The value written by `crud.create`, `crud.update`, `crud.upsert`                      | `… & Record<string, unknown>`                           |
| The record passed to `mergeEntityRecord`                                              | `Record<string, unknown>`                               |

## Where it does not apply

Data types written as interfaces are fine
everywhere: `schema<Post>()`, the data passed to `normalize`, and all result
types. So are entity schemas, and schema objects written inline. The type
engine itself (`NormalizedEntities`, `NormalizedResult`, `ExtractInputType`,
`ListRelationPathsByBucket`) gives the same result for both forms.

## Why: what TypeScript does

This is a TypeScript rule, not a choice of this library.

When TypeScript checks "does `X` fit `{ [key: string]: V }`?", it treats the
two forms differently:

- `type X = { … }`: TypeScript looks at every property `X` has. If they all
  fit `V`, `X` is accepted. This is called an implicit index signature.
- `interface X { … }`: TypeScript refuses, unless the interface itself
  declares `[key: string]: …`.

The reason is that an interface is open. A second declaration with the same
name, in the same file or added to a package from another file, is merged
into it:

```ts
interface Merged {
  posts: PostRecord;
}

// A second declaration with the same name is merged into the first one:
// `Merged` now has `posts` AND `count`.
interface Merged {
  count: number;
}
```

So TypeScript cannot promise that "every member fits `V`" stays true for an
interface. A type alias is closed: its members are fixed where it is written,
so they can be checked right there. The TypeScript team treats this as
intended; the issue asking to change it
([microsoft/TypeScript#15300](https://github.com/microsoft/TypeScript/issues/15300),
"Index signature is missing in type (only on interfaces, not on type alias)")
is closed as not planned.

### The four combinations

An adapter creates its bucket map from its schema, so application code
rarely writes one. Where it does, to name an adapter type such as
`GraphAdapterHandle<TBuckets>`, two index signatures are checked: one on the
bucket map and one on each record type
(`Record<string, Record<string, unknown>>`). Each of the two fails on its own
when its type is an interface.

```ts
type PostRecordAlias = { id: string; title: string; comments: string[] };
interface PostRecordInterface {
  id: string;
  title: string;
  comments: string[];
}
```

| Bucket map  | Record      | Result                           |
| ----------- | ----------- | -------------------------------- |
| `type`      | `type`      | accepted                         |
| `type`      | `interface` | rejected at the record           |
| `interface` | `type`      | rejected at the bucket map       |
| `interface` | `interface` | rejected at the bucket map first |

The compiler names the type that is missing the index signature. First the
bucket map, then a record:

```text
Type 'Buckets' does not satisfy the constraint 'EntityBucketMap'.
  Index signature for type 'string' is missing in type 'Buckets'.

Type 'Buckets' does not satisfy the constraint 'EntityBucketMap'.
  Property 'posts' is incompatible with index signature.
    Type 'PostRecordInterface' is not assignable to type 'EntityRecord'.
      Index signature for type 'string' is missing in type 'PostRecordInterface'.
```

A constraint written as a mapped type over the type's own keys,
`{ [K in keyof T]: … }`, does not ask for an index signature and treats both
forms alike. The type engine uses only such checks, which is why it gives the
same result for both.

## What to do

Any of these is accepted:

```ts
// 1. Write the type as an alias.
type Buckets = { posts: PostRecord };

// 2. Wrap an interface you cannot change (type-fest).
type Buckets = { posts: Simplify<PostRecord> };

// 3. Keep the interface as a check, but let the value keep its own type.
const feed = { feed: [postEntity] } satisfies FeedSchema;
normalize(data, feed);

// 4. Spread a value typed with an interface.
graph.crud.create({ bucketKey: 'posts', id: 'p1', entity: { ...record } });
mergeEntityRecord({ ...record }, { title: 'New' });
```
