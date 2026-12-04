# Jotai Entities

Keep server data in Jotai, normalized, and let React re-render only what
changed.

![Three stages. 1: a nested post is loaded, with Ada in it twice, as author and as the writer of a comment. 2: the Jotai store keeps five pieces, each in its own atom: post p1, comments c1 and c2, users u1 and u2. Renaming Ada changes the atom of u1 and no other. 3: six components are subscribed to the atoms they show: the row of the post, two rows of comments and three names. The two names that read u1 render again, the other four do not.](docs/images/write-store-read.svg)

1. **You load data the way the server sends it.** Nested, and with the same
   entity in it more than once: Ada is the author of the post and of a
   comment. `ingest` takes it apart by id, so Ada is kept once.
2. **The store keeps each piece in its own atom.** This is what makes it
   reactive, and not just a place to keep data. Every piece is a Jotai atom:
   a value that components subscribe to. A change names an entity by its id
   and is one write: renaming Ada changes the atom of `u1`. Every other atom
   keeps the value it had.
3. **Components subscribe to the atoms they show.** The store notifies the
   readers of an atom that changed, and nobody else. Both labels that show
   Ada render again; the post title and Bob's comment do not.

Why not Jotai alone, or a normalizer alone:

- **Jotai alone leaves the normalizing to you.** Every routine that loads,
  creates, updates or removes server data has to take it apart and keep the
  atoms in step, by hand, again and again.
- **A normalizer alone gives you plain objects.** They are new on every
  call, and React compares by reference. So everything renders again,
  changed or not.

This library does both jobs as one. You describe your data once. It keeps
every entity once, each piece in an atom of its own, and replaces a piece
only when its content really changed.

New here? Start with the [quick start](#quick-start). Want the reasons first?
Read [why this exists](#why-this-exists).

## Contents

- [Imports](#imports)
- [Quick start](#quick-start)
- [What you use, at a glance](#what-you-use-at-a-glance)
- [Describe your data](#describe-your-data)
  - [What holds in both notations](#what-holds-in-both-notations)
  - [Where the two notations differ](#where-the-two-notations-differ)
- [The literal notation](#the-literal-notation)
  - [Write a literal schema](#write-a-literal-schema)
  - [Close a circle with `define`](#close-a-circle-with-define)
  - [Bind a literal schema to the adapter](#bind-a-literal-schema-to-the-adapter)
  - [What the compiler reports for a literal schema](#what-the-compiler-reports-for-a-literal-schema)
- [The builder notation](#the-builder-notation)
  - [Write a builder schema](#write-a-builder-schema)
  - [The four calls](#the-four-calls)
  - [Close a circle with `entityWithSelf`](#close-a-circle-with-entitywithself)
  - [Bind a builder schema to the adapter](#bind-a-builder-schema-to-the-adapter)
  - [What the compiler reports for a builder schema](#what-the-compiler-reports-for-a-builder-schema)
  - [Load a part of an entity](#load-a-part-of-an-entity)
  - [Name the types](#name-the-types)
- [Create the adapter](#create-the-adapter)
- [Load data](#load-data)
- [Read in components](#read-in-components)
- [Change data](#change-data)
- [Errors](#errors)
- [Good to know](#good-to-know)
- [React to writes](#react-to-writes)
- [TypeScript](#typescript)
- [Debugging](#debugging)
- [Why this exists](#why-this-exists)
- [Further reading](#further-reading)

## Imports

| Import from | What you get |
| --- | --- |
| `jotai-entities` | `schema`, `normalize`, `denormalize` and the schema types |
| `jotai-entities/builder` | `schema` and `listOf` of the [builder notation](#the-builder-notation) |
| `jotai-entities/adapter` | `createSchemaBoundGraphAdapter`, `createTypedGraphAdapter` and the adapter types |
| `jotai-entities/merge-v2` | `mergeEntityRecord`, the merge function on its own |

The library works on a Jotai 3 store. Your components read its atoms with
Jotai's own hooks (`useAtomValue`).

## Quick start

```tsx
import { memo } from 'react';
import { Provider, useAtomValue } from 'jotai';
import { createStore, type Atom } from 'jotai/vanilla';
import { schema } from 'jotai-entities';
import {
  createSchemaBoundGraphAdapter,
  type GraphBucketMapFromSchema,
  type LinkedAtomOf
} from 'jotai-entities/adapter';

// 1. Describe your data.
type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };
type Post = { id: string; title: string; author: User; comments: Comment[] };

const user = schema<User>().entity('users');
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  comments: [comment]
});

// 2. Create the adapter, once, for your store.
const store = createStore();
const { graph, ingest } = createSchemaBoundGraphAdapter({
  store,
  schema: [post]
});

// 3. Load data as it comes from the server. Ada is in it twice.
ingest([
  {
    id: 'p1',
    title: 'Hello world',
    author: { id: 'u1', name: 'Ada' },
    comments: [
      { id: 'c1', body: 'Nice!', author: { id: 'u1', name: 'Ada' } },
      { id: 'c2', body: 'Agreed', author: { id: 'u2', name: 'Bob' } }
    ]
  }
]);

// 4. Read it in components. A relation is an atom: a component passes it
//    on, and the child reads it.

// A user has no relations, so its atom holds your own type.
const UserName = ({ user }: { user: Atom<User | undefined> }) => {
  const value = useAtomValue(user);

  return <b>{value?.name}</b>;
};

// A comment has one: in its atom, `author` is the atom of a user. The type
// comes from the schema.
type Buckets = GraphBucketMapFromSchema<[typeof post]>;
type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;

// `memo` on the rows of a list, and only there: see "Lists" below.
const CommentRow = memo(({ comment }: { comment: CommentAtom }) => {
  const value = useAtomValue(comment);

  if (!value) return null;

  return (
    <li>
      <UserName user={value.author} />: {value.body}
    </li>
  );
});

// The list has an atom of its own: a comment that is added renders this
// component, not the post.
const CommentList = ({
  comments
}: {
  comments: Atom<CommentAtom[] | undefined>;
}) => {
  const commentAtoms = useAtomValue(comments) ?? [];

  return (
    <ul>
      {commentAtoms.map(commentAtom => (
        <CommentRow key={`${commentAtom}`} comment={commentAtom} />
      ))}
    </ul>
  );
};

// Asks the adapter for one post, and hands its relations on as atoms.
const PostRow = memo(({ id }: { id: string }) => {
  const post = useAtomValue(graph.selectors.linkedEntityAtom('posts', id));

  if (!post) return null;

  return (
    <article>
      <h2>{post.title}</h2>
      <p>
        by <UserName user={post.author} />
      </p>
      <CommentList comments={post.comments} />
    </article>
  );
});

const PostList = () => {
  const ids = useAtomValue(graph.selectors.orderAtom('posts'));

  return (
    <main>
      {ids.map(id => (
        <PostRow key={id} id={id} />
      ))}
    </main>
  );
};

const App = () => (
  <Provider store={store}>
    <PostList />
  </Provider>
);

// 5. Change it once. Ada is stored once, so renaming her is one write.
graph.crud.update({
  bucketKey: 'users',
  id: 'u1',
  partial: { name: 'Ada L.' }
});
```

This is the example of the picture at the top. What the store holds after
step 3:

```
posts     p1  { title: 'Hello world', author: 'u1' }   comments: ['c1', 'c2']
comments  c1  { body: 'Nice!',  author: 'u1' }
          c2  { body: 'Agreed', author: 'u2' }
users     u1  { name: 'Ada' }                           once, not twice
          u2  { name: 'Bob' }
```

After step 5 both places that show Ada read `Ada L.`. The two `UserName`
components that show her rendered again. The list, the post, both comment
rows and Bob's name did not. Loading the same data a second time renders
nothing at all.

Why the post is left alone: it holds the atom of its author, and does not
read it. Only the components that read Ada are told.

![Three columns: stored atoms, views and components, with one row each for a user, a post and the list of the post. Every view reads its own stored piece, and every component reads one view. The view of the post holds the atoms of the user view and of the list view and does not read them. Ada is renamed: the stored user changes, the user view is worked out again, and UserName renders. The post and its list are untouched, and their components do not render.](docs/images/relations-as-atoms.svg)

Only `PostList` and `PostRow` ask the adapter, each by a bucket name: one
for the ids of the posts, one for a post. `UserName`, `CommentRow` and
`CommentList` take an atom and know nothing else, so they can stand wherever
such an atom is at hand.

## What you use, at a glance

Everything you touch day to day, in one table. The sections below take the
rows in turn.

| You want to | You use | From |
| --- | --- | --- |
| **[Describe your data](#describe-your-data)** | | |
| say what an entity is, and where its relations lead | `schema<Post>().entity('posts', { author: user, comments: [comment] })` | `jotai-entities` |
| close a circle | `.define(self => ({ replies: [self] }))` | the schema |
| the same in the [builder notation](#the-builder-notation) | `schema<Post>().entity('posts', { author: user, comments: listOf(comment) })`, and `entityWithSelf` for a circle | `jotai-entities/builder` |
| **[Set up](#create-the-adapter), once per store** | `createSchemaBoundGraphAdapter({ store, schema: [post] })`, which gives `graph` and `ingest` | `jotai-entities/adapter` |
| the same for a builder schema | `createTypedGraphAdapter({ store, schema: listOf(post) })` | `jotai-entities/adapter` |
| **[Load](#load-data)** | `ingest(data)` | the adapter |
| **[Read in a component](#read-in-components)** | | `graph.selectors` |
| an entity, with its relations as atoms | `linkedEntityAtom(bucket, id)` | |
| the ids of a bucket, or of the latest load | `orderAtom(bucket)`, `resultAtom` | |
| one narrow piece, by id | `entityFieldsAtom(bucket, id)`, `relationIdListAtom(bucket, id, path)` | |
| **[Read outside React](#outside-react)** | `bucket(b).entityRecord(id)`, `.relationIdList(id, path)`, `.idList()`, `result()` | `graph.query` |
| **[Write](#change-data)** | | |
| an entity | `create`, `update`, `upsert`, `remove` | `graph.crud` |
| a list of related ids | `appendIds`, `prependIds`, `removeIds`, `replaceIds` | `graph.relationOps` |
| **[Types](#typescript)** | | |
| the atom of an entity without relations | `Atom<User \| undefined>`, your own type | `jotai/vanilla` |
| the atom of an entity with relations | `LinkedAtomOf<Buckets, 'comments'>`, with `GraphBucketMapFromSchema<[typeof post]>` | `jotai-entities/adapter` |

Not in this table, because you rarely need them: `normalize` and
`denormalize` on their own, `ingestPayload`, four more atoms
(`entityAtom`, `relationPathListAtom`, `sizeAtom`, `bucketKeysAtom`),
`crud.read`, the `debug` functions, the two callbacks and
`mergeEntityRecord`. Each has its place further down.

## Describe your data

A schema says which entities there are and which of their fields point at
other entities. It is the only source for that: nothing is guessed from the
data.

A schema is written in one of two notations. Both say the same thing, and
the same data is stored the same way with either.

| | [Literal notation](#the-literal-notation) | [Builder notation](#the-builder-notation) |
| --- | --- | --- |
| a relation is written as | a shape: `[comment]` | a call: `listOf(comment)` |
| `schema` comes from | `jotai-entities` | `jotai-entities/builder` |
| the adapter is created with | `createSchemaBoundGraphAdapter` | `createTypedGraphAdapter` |

Both notations are shown below on the same types:

```ts
type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User; replies?: Comment[] };
type Meta = { note: string; editors: User[] };
type Post = {
  id: string;
  title: string;
  tags: string[];
  author: User;
  comments: Comment[];
  meta: Meta;
};
```

### What holds in both notations

- **The first argument of `entity` is the bucket.** All posts are stored
  under `'posts'`.
- **Every entity needs an `id` that is a string.** Convert numeric ids
  before you load them.
- **A field the schema does not name is plain data.** `tags: string[]` stays
  an array of strings on the post, duplicates included.
- **A list relation** is stored as a list of ids, without duplicates, and has
  an atom of its own.
- **A single relation** is stored as one id on the entity. A component
  follows it as an atom, see [Follow relations](#follow-relations). It has
  no write function of its own yet: to point it at another entity, write the
  entity (`crud.update`).
- **The two cannot be mixed.** A schema of one notation inside a schema of
  the other does not compile.

### Where the two notations differ

| | Literal notation | Builder notation |
| --- | --- | --- |
| a misspelt relation field | does not compile | is not reported |
| a relation of the wrong kind | does not compile, at the schema | does not compile, at the first use |
| a circle | `define`, before the first use | `entityWithSelf`, when the schema is created |
| the data `normalize` takes when you call it on its own, from `jotai-entities` | any object | the whole declared type |
| a bucket the schema does not have, as in `graph.query.bucket('drafts')` | compiles, and is a `TypeError` at run time | does not compile |
| `denormalize` with an id that is not among the entities | `undefined` in its place | a `TypeError` |
| the name of the bucket map, for `LinkedAtomOf` | `GraphBucketMapFromSchema<[typeof post]>` | none yet, see [Name the types](#name-the-types) |

## The literal notation

A relation is written as the shape of the data it holds: a schema for one
entity, a schema in brackets for a list, an object for a plain object with
relations inside.

### Write a literal schema

```ts
import { schema } from 'jotai-entities';

const user = schema<User>().entity('users');

const comment = schema<Comment>()
  .entity('comments', { author: user })
  // An entity that refers to itself is completed with `define`.
  .define(self => ({ replies: [self] }));

const post = schema<Post>().entity('posts', {
  author: user, // one entity:        a single relation
  comments: [comment], // a list of entities: a list relation
  meta: { editors: [user] } // a list inside a plain object, path 'meta.editors'
});
```

### Close a circle with `define`

A comment has replies, which are comments. The schema of the comment does
not exist yet while its relations are written, so the relation that leads
back is added afterwards, with `define`.

**Complete a schema before you use it.** `define` is for the time before
the first use: before an adapter is created over the schema, and before
the first `normalize` or `denormalize` with a schema that reaches it.
Afterwards a `define` that adds, removes or re-points a relation throws a
`TypeError` and changes nothing; one that repeats the relations passes.

### Bind a literal schema to the adapter

```ts
import { createSchemaBoundGraphAdapter } from 'jotai-entities/adapter';

const bound = createSchemaBoundGraphAdapter({ store, schema: [post] });
```

The schema you bind an adapter to describes the data you will load:

| Root schema | Data it takes | `result` |
| --- | --- | --- |
| `[post]` | `Post[]` | `string[]` |
| `post` | `Post` | `string` |
| `{ feed: [post], me: user }` | `{ feed: Post[]; me: User }` | `{ feed: string[]; me: string }` |

### What the compiler reports for a literal schema

- **A mistake in the schema is refused where you write it.** A misspelt
  field (`{ autor: user }`) and a relation of the wrong kind
  (`{ author: [user] }`) do not compile.
- **The data you load is held against your type.** `bound.ingest` and
  `bound.normalize` ask for the whole declared type, see
  [Load a part of an entity](#load-a-part-of-an-entity). Only `normalize`
  called on its own, from `jotai-entities`, takes any object.
- **A bucket the schema does not have compiles.** `graph.query.bucket('drafts')`
  is a `TypeError` at run time.

## The builder notation

A relation is written as a call that says what stands at the field.

### Write a builder schema

```ts
import { listOf, schema } from 'jotai-entities/builder';

const user = schema<User>().entity('users', {});

// An entity that refers to itself gets its relations in two groups: the
// ones to other schemas, and the ones that lead back. The second group
// comes from a function that is handed the entity itself.
const comment = schema<Comment>().entityWithSelf(
  'comments',
  { author: user },
  self => ({ replies: listOf(self) })
);

const post = schema<Post>().entity('posts', {
  author: user, // one entity:        a single relation
  comments: listOf(comment), // a list of entities: a list relation
  // a plain object with relations inside, path 'meta.editors'
  meta: schema<Meta>().object({ editors: listOf(user) })
});
```

### The four calls

| You write | For |
| --- | --- |
| `schema<User>().entity('users', {})` | an entity. The second argument is its relations: the empty object when it has none |
| `listOf(comment)` | a list of what stands in the call: entities, plain objects, or lists again |
| `schema<Meta>().object({ … })` | a plain object that has relations inside. It needs a type of its own, here `Meta` |
| `schema<Comment>().entityWithSelf(bucket, relations, self => …)` | an entity with relations that lead back to itself |

### Close a circle with `entityWithSelf`

**A schema is complete when it is created.** There is no `define`, and
nothing can change a schema afterwards. So the relation that leads back is
given at creation, by a function that is handed the entity itself: see
`comment` above.

Two entities that point at each other are written the same way. The second
entity is created inside the function:

```ts
type User = { id: string; name: string; contactList?: ContactList };
type ContactList = { id: string; contacts: User[] };

const user = schema<User>().entityWithSelf('users', {}, self => ({
  contactList: schema<ContactList>().entity('contactLists', {
    contacts: listOf(self)
  })
}));
```

### Bind a builder schema to the adapter

```ts
import { createTypedGraphAdapter } from 'jotai-entities/adapter';

const bound = createTypedGraphAdapter({ store, schema: listOf(post) });
```

The schema you bind an adapter to describes the data you will load:

| Root schema | Data it takes | `result` |
| --- | --- | --- |
| `listOf(post)` | `Post[]` | `string[]` |
| `post` | `Post` | `string` |
| `schema<Feed>().object({ feed: listOf(post), me: user })` | `{ feed: Post[]; me: User }`, declared as `Feed` | `{ feed: string[]; me: string }` |

### What the compiler reports for a builder schema

- **A relation of the wrong kind is refused at the first use**, not where
  the schema is written. `{ author: listOf(user) }` compiles; `normalize`
  and `ingest` with that schema do not.
- **A misspelt field is not reported.** `{ autor: user }` compiles and
  loads, and `author` then stays plain nested data on the post. Hold the
  names against your type.
- **The data you load is held against your type.** See the next section.
- **A bucket the schema does not have does not compile.**
  `graph.query.bucket('drafts')` is refused.

### Load a part of an entity

With either notation, `ingest` and `normalize` of the adapter ask for the
whole declared type. A part of an entity is written through `crud`:

```ts
// Does not compile: `title`, `tags`, `author` and `meta` are missing.
bound.ingest([{ id: 'p1', comments: [] }]);

// A part of an entity:
bound.graph.crud.update({
  bucketKey: 'posts',
  id: 'p1',
  partial: { title: 'New title' }
});
```

### Name the types

Every call is typed from the root, as with a literal schema: bucket keys,
entity types, relation paths, results. Only the name of an atom's type is
taken differently, from the selector:

```ts
type PostAtom = ReturnType<
  typeof bound.graph.selectors.linkedEntityAtom<'posts'>
>;
```

`GraphBucketMapFromSchema` is for the literal notation. On a builder schema
it compiles and accepts every bucket name, so do not use it there.

## Create the adapter

Create one adapter per Jotai store, in one place, and pass it down. Do not
create adapters in leaf modules.

The call is shown with each notation:
[literal](#bind-a-literal-schema-to-the-adapter),
[builder](#bind-a-builder-schema-to-the-adapter).

| You get | For |
| --- | --- |
| `bound.graph` | reading and writing: `selectors`, `crud`, `relationOps`, `query`, `debug` |
| `bound.ingest(data)` | loading nested data |
| `bound.ingestPayload(payload)` | loading data you normalized yourself |
| `bound.normalize(data)` / `bound.denormalize(result, entities)` | nested to flat and back, without storing |

`bound.graph` is the same with both: everything from [Load data](#load-data)
on reads the same for a schema of either notation.

Every bucket the root schema reaches is known to the adapter: with `[post]`
or `listOf(post)` above these are `posts`, `comments` and `users`. A bucket
the schema does not describe is refused (see [Errors](#errors)).

## Load data

```ts
const { result, entities, resultAtom } = bound.ingest(postsFromServer);
// result     => ['p1', 'p2']        the ids, in the order of the data
// entities   => { posts: { p1: … }, comments: { … }, users: { … } }
// resultAtom => an atom of the ids, to read in a component
```

`result` is a snapshot of this call. `resultAtom` is the adapter's one result
atom (`graph.selectors.resultAtom`): it shows the result of the most recent
ingest, so a list component that reads it follows the next load.

### Loading the same entity again

Data for an entity that is stored already is merged into it, and the data you
load wins:

1. A field that is in the data you load replaces the stored value. A list of
   related entities is replaced as a whole, not added to the stored list.
2. A field that is not in the data you load, or is `undefined`, is kept.
3. `null` is a value: it is stored.
4. Plain nested objects are merged field by field.

```ts
// stored: { id: 'p1', title: 'Post 1', comments: ['c1', 'c2'], … }

bound.ingest([{ ...post1, title: 'Post 1, edited', comments: [comment3] }]);

// stored: { id: 'p1', title: 'Post 1, edited', comments: ['c3'], … }
// title:    in the data, so it replaces the stored value
// comments: in the data, so the list is replaced, not added to
```

Data can leave a field out only where your type marks it optional, as
`replies` of a comment is. Such a field is kept. To add to a list, use
`relationOps.appendIds`. To take an id out of a list, load the new list or
use `relationOps.removeIds`. To clear a field, load `null`; the type of the
field has to allow it.

`crud.update` and `crud.upsert` follow the same rule, and they take a part
of an entity: see [Load a part of an entity](#load-a-part-of-an-entity).

## Read in components

There are two ways to get at a piece of data. They read the same store and
work together.

| Way | You have | You get | Use it for |
| --- | --- | --- | --- |
| [follow relations](#follow-relations) | an entity, read with `linkedEntityAtom` | every relation as an atom, to pass on | nested data: a post with its author and its comments |
| [single pieces](#single-pieces-by-id) | a bucket and an id | the atom of one piece | a component that has only an id, or shows one narrow piece |

Both come from `graph.selectors` and are read with `useAtomValue`.

- An entity that does not exist reads as `undefined`, a bucket without
  entities as `[]` or `0`. A component can mount before its data arrives and
  will render when it does.
- When an entity is removed its atoms give `undefined`; when it comes back
  they follow it again. No atom has to be asked for anew.

### Follow relations

`linkedEntityAtom(bucket, id)` gives an entity as it is stored, with every
relation exchanged for an atom. A component passes such an atom on, and the
child reads it. This is what `PostRow`, `CommentList`, `CommentRow` and
`UserName` do in the [quick start](#quick-start).

| In the linked entity | Is |
| --- | --- |
| a single relation, `post.author` | the atom of that user |
| a list relation, `post.comments` | one atom; its value is the list of the comments' atoms |
| a relation inside a plain part, `post.meta.editors` | the same, where it stands |
| everything else, `post.title` | the stored value |

A linked entity is your own type, with every relation exchanged for an atom
of your related type:

| A comment | `author` is | The whole type |
| --- | --- | --- |
| as you declare it, `Comment` | `User` | `{ id; body; author: User }` |
| as it is stored | the id, a `string` | `{ id; body; author: string }` |
| as it is linked | an atom of a `User` | `{ id; body; author: Atom<User \| undefined> }` |

So a component states what it is passed with the types you have:

- **An entity without relations** (`User`): its atom is
  `Atom<User | undefined>`. Stored, linked and declared are one type.
- **An entity with relations** (`Comment`, `Post`): take the name from the
  adapter, `LinkedAtomOf<Buckets, 'comments'>`, as the quick start does.
  `LinkedEntityOf<Buckets, 'comments'>` is the value inside that atom.

What renders, with the components and the data of the quick start:

| What happens | Renders |
| --- | --- |
| a comment's body changes | the row of that comment, with the `UserName` inside it |
| Ada changes her name | the two `UserName`s that show Ada |
| a comment is added to the post | `CommentList` and the new row; the rows that were there do not |
| the post's title changes | `PostRow`, and with it its `UserName` and `CommentList`; no comment row |
| a second post is loaded | `PostList` and the new `PostRow`; the first one does not |
| values that are already stored are written again | nothing |

- **The reader of an entity is left alone when something it points at
  changes.** A relation is the atom of the related entity, not its data, so
  nothing of Ada is inside the value of the post.
- **It renders its reader again** when a field of the entity changes, or
  when a list is added to it or dropped from it. Not when the ids inside a
  list change: the list has its own atom for that.
- **The types come from the schema.** `post.author` is typed as an atom of
  a user, `post.comments` as an atom of a list of comment atoms, at any
  depth. Nothing is written out by hand.
- **A related entity that is not loaded** has an atom that holds
  `undefined`. The component that reads it renders when the entity arrives.
- **A list is there when the entity has one.** A post that was stored
  without `comments` has no `comments` atom, and gets it with its first
  comment.
- **A list inside a list of plain objects** (`items: [{ parts: [part] }]`)
  is stored with its item. It is a plain list of atoms, with no atom around
  it.
- **Data that contains itself is fine.** Each step is an atom, so following
  a user to her contacts and back ends where it began.

### Lists

A list is read in one of two ways, and each row is passed one thing:

| The list | Read it with | Pass each row |
| --- | --- | --- |
| the entities of a relation, `post.comments` | the atom of the relation | its atom |
| the entities of a bucket, or of the latest load | `orderAtom(bucket)` or `resultAtom` | its `id` |

`CommentList` and `PostList` in the [quick start](#quick-start) are the two.
Wrap the row component in `memo`, and pass it that one thing and nothing
else.

| What happens | List | Rows that render |
| --- | --- | --- |
| a field or a list of one entity changes | does not render | the row of that entity |
| an entity is added | renders once | the new row |
| an entity is removed | renders once | none |
| several entities are loaded in one `ingest` | renders once | the new rows, once each |

Why the row needs `memo`: the atoms decide which component is notified, and
a row is never notified for data that did not change. But when an entity is
added or removed the list itself has to render, and React then renders every
child of the list again, whatever the child reads. `memo` on the row is what
stops that: React compares the row's props, finds the same atom or the same
`id`, and skips the row.

Where to put it, measured with 1,000 rows and one added. The numbers are the
same for rows that are passed an atom and for rows that are passed an `id`:

| `memo` is | Rows that render |
| --- | --- |
| on the row | 1 |
| nowhere | 1,001 |
| on the list | 1,001 |
| on a component inside the row | 1,001 (only that inner component is skipped) |
| on the row, but the list passes it a function it creates while rendering | 1,001 |

So:

- **On the row, not on the list.** The list has to render when its ids
  change; `memo` on it changes nothing.
- **Pass the row one thing that stays the same: its atom, or its `id`.**
  The atom of an entity is the same object every time it is asked for. An
  object or a function created in the list's render is a new value every
  time, so the comparison fails and every row renders. Whatever else a row
  needs, it reads from an atom.
- **Nowhere else by default.** A component renders when the atom it reads
  changes. `memo` only matters for a component that sits under one that
  renders often, and the row of a list is that place.

### Single pieces, by id

A component that has only an id, or that shows one narrow piece, asks for
the atom of that piece:

| Atom | Value | Renders again when |
| --- | --- | --- |
| `entityFieldsAtom(bucket, id)` | the entity without its list relations | a field changes |
| `relationIdListAtom(bucket, id, path)` | the ids of one list | the ids of that list change |
| `entityAtom(bucket, id)` | the whole entity, lists included | a field or any of its lists changes |
| `linkedEntityAtom(bucket, id)` | the entity with every relation as an atom, see [Follow relations](#follow-relations) | a field changes, or a list is added or dropped |
| `relationPathListAtom(bucket, id)` | the paths of the lists the entity has | a list is added or dropped |
| `orderAtom(bucket)` | the ids of the bucket, in the order they were added | an entity is added or removed |
| `sizeAtom(bucket)` | how many entities the bucket holds | that number changes |
| `bucketKeysAtom` | the buckets that hold an entity | a bucket gets its first entity or loses its last |
| `resultAtom` | the `result` of the latest ingest | another result is loaded |

`entityAtom` is the convenient one and the widest: it renders again on any
change of the entity. A component that shows a title should read
`entityFieldsAtom`, one that shows comments `relationIdListAtom`.

```tsx
// Renders again when the title changes, not when a comment is added.
const PostTitle = ({ id }: { id: string }) => {
  const fields = useAtomValue(graph.selectors.entityFieldsAtom('posts', id));

  return <h2>{fields?.title}</h2>;
};

// Renders again when a comment is added, not when the title changes.
const CommentCount = ({ id }: { id: string }) => {
  const ids = useAtomValue(
    graph.selectors.relationIdListAtom('posts', id, 'comments')
  );

  return <span>{ids?.length ?? 0}</span>;
};
```

### Atoms of your own

You can derive atoms from the selector atoms. Keep such an atom: at module
level, or in `useMemo` when it depends on a prop. An atom created anew in
every render makes the component subscribe again on every render.

```tsx
// Module level: created once.
const p1TitleAtom = atom(
  get => get(graph.selectors.entityFieldsAtom('posts', 'p1'))?.title
);

// Depends on a prop: created once per id.
const PostTitleLength = ({ id }: { id: string }) => {
  const lengthAtom = useMemo(
    () =>
      atom(
        get =>
          get(graph.selectors.entityFieldsAtom('posts', id))?.title.length ?? 0
      ),
    [id]
  );

  return <span>{useAtomValue(lengthAtom)}</span>;
};
```

The selector atoms themselves need no `useMemo`: asking twice gives the same
atom.

### Outside React

For code that runs once and does not need to follow changes (an event
handler, a service), read the value of the moment:

```ts
graph.query.bucket('posts').entityRecord('p1'); // the whole entity, or undefined
graph.query.bucket('posts').relationIdList('p1', 'comments'); // string[]
graph.query.bucket('posts').idList(); // string[]
graph.query.result(); // the result of the latest ingest
graph.crud.read({ bucketKey: 'posts', id: 'p1' }); // the whole entity, or undefined
```

`store.get(atom)` on any selector atom gives the same values.

## Change data

### Entities: `crud`

```ts
graph.crud.create({
  bucketKey: 'comments',
  id: 'c3',
  entity: { body: 'third' }
});
// => true; false when comments/c3 exists already (nothing is written then)

graph.crud.update({
  bucketKey: 'posts',
  id: 'p1',
  partial: { title: 'New title' }
});
// => true; false when posts/p1 does not exist (nothing is written then)

graph.crud.upsert({
  bucketKey: 'posts',
  id: 'p2',
  partial: { title: 'Post 2' }
});
// => { created: true } the first time, { created: false } afterwards

graph.crud.remove({ bucketKey: 'posts', id: 'p2' });
// => true; false when there was nothing to remove
```

`create`, `update` and `upsert` work like
[loading the same entity again](#loading-the-same-entity-again): the fields
you pass are written over the stored ones, and what you leave out stays. You do not pass the `id` inside the record; it is
taken from the call.

### Lists: `relationOps`

```ts
const target = { bucketKey: 'posts', id: 'p1', relationPath: 'comments' } as const;

// list before: ['c1', 'c2']
graph.relationOps.appendIds({ ...target, ids: ['c2', 'c3'] }); // ['c1', 'c2', 'c3']
graph.relationOps.prependIds({ ...target, ids: ['c0'] }); // ['c0', 'c1', 'c2', 'c3']
graph.relationOps.removeIds({ ...target, ids: ['c1'] }); // ['c0', 'c2', 'c3']
graph.relationOps.replaceIds({ ...target, ids: ['c9'] }); // ['c9']
```

- An id that is in the list already is not added a second time.
- What each returns is in [What a write answers](#what-a-write-answers).
- A relation operation never creates an entity, and it does not check that
  the ids you pass exist as entities.

### What a write answers

Whether it was carried out:

| Call | Is carried out when | Answer |
| --- | --- | --- |
| `crud.create` | the entity does not exist yet | `true`, otherwise `false` |
| `crud.update` | the entity exists | `true`, otherwise `false` |
| `crud.upsert` | always | `{ created: true }` when the entity was new, `{ created: false }` when it existed |
| `crud.remove` | the entity exists | `true`, otherwise `false` |
| `appendIds`, `prependIds`, `removeIds` | the entity exists, the field is a list relation of the schema, and `ids` is not empty | `true`, otherwise `false` |
| `replaceIds` | the entity exists and the field is a list relation of the schema; an empty `ids` empties the list | `true`, otherwise `false` |

- `false` says the call was not carried out. Nothing was written.
- The answer does not say whether stored data changed. A write equal to what
  is stored is carried out and answers `true`, and nothing renders again.
- A call that breaks an input rule throws, see [Errors](#errors).

### What a write re-renders

| Write | Readers of the fields | Readers of that list | Readers of the whole entity |
| --- | --- | --- | --- |
| a field changes | render | no | render |
| the ids of a list change | no | render | render |
| a field and a list in one write | render | render | render, once |
| values that are already stored | no | no | no |

The last row holds for every write: loading an equal payload, an update with
equal values (a new array with the same ids counts as equal), appending an
id that is there already.

## Errors

Input that cannot be right is not repaired and not ignored. The call throws a
`TypeError`, and the store is left exactly as it was.

| What you passed | Thrown by | Message |
| --- | --- | --- |
| an id that is not a string | `ingest`, `normalize`, `crud`, `relationOps` | `Entity "posts": the id must be a string, got number.` |
| the empty string as an id | same | `Entity "posts": the id must not be an empty string.` |
| an object without an `id` where the schema says an entity belongs | `ingest`, `normalize` | `Entity "users": the id must be a string, got undefined.` |
| a bucket the schema does not describe | `ingestPayload`, `crud`, `relationOps` | `Bucket "drafts": the schema does not describe this bucket.` |
| an entry of `ids` that is not a string with content | `relationOps` | `Entity "posts": the list "comments" must hold string ids, got number at index 1.` |
| a list relation that is not a list of string ids | `ingestPayload`, `crud` | same, or `Entity "posts": the list "comments" must be a list of string ids, got string.` |
| an entity whose `id` differs from the key it sits under | `ingestPayload` | `Entity "posts": the id "p8" does not match its key "p9".` |
| a record whose `id` differs from the id of the call | `crud` | `Entity "posts": the id "p2" of the record does not match the id "p1" of the call.` |
| a `define` that changes the relations of a schema already in use | `define` | `Bucket "posts": its definition is locked, because the schema is in use (added: "comments"). Define all relations before the schema is first used.` |

- A load is all or nothing: one faulty entity, and nothing of that payload is
  stored.
- A list relation that is missing or `null` is fine: the entity then has no
  such list.
- Reading never throws. An unknown bucket or id reads as empty.
- TypeScript rejects most of these before they run. The checks are for data
  the compiler does not see, such as parsed JSON.

## Good to know

### Load many entities with `ingest`, not in a loop

Adding or removing an entity makes every mounted component that reads a
single entity of that bucket look its entity up again. None of them renders,
but the look-ups take time. Measured with one mounted row per stored post:

| Mounted rows | One add | 1,000 adds, one `crud.create` each | 1,000 adds in one `ingest` |
| --- | --- | --- | --- |
| 1,000 | 2.5 ms | 2.1 s | 7 ms |
| 10,000 | 33 ms | 29.5 s | 40 ms |

A single `crud.create` or `crud.remove` is fine. Many belong in one load.
There is no bulk form of `remove`.

### When the same entity appears twice in one load

Nested data often contains the same entity more than once: a post in a list,
and the same post again inside one of its comments. The rule from
[Loading the same entity again](#loading-the-same-entity-again) applies
between the two: the one that comes later in the data is written over the
earlier one, field by field.

So a short mention of an entity should carry its `id` and nothing else. If it
also carries an empty list, that empty list is written over the full one:

```ts
const { entities } = normalize(
  [
    { id: 'p1', title: 'Post 1', comments: [{ id: 'c1', body: 'first' }] },
    { id: 'p1', comments: [] } // p1 again, with an empty list
  ],
  [post]
);
// entities.posts.p1 => { id: 'p1', title: 'Post 1', comments: [] }

// With { id: 'p1' } as the second entry, the list would have stayed ['c1'].
```

### The order of keys in an entity

In the whole entity (`entityAtom`, `query`, `crud.read`) the list relations
come after the plain fields, whatever order the data had them in.

### Removed entities are released

An entity you remove is given up together with its record, once no component
reads it any more. You do not have to clean anything up.

## React to writes

Two optional callbacks, given when the adapter is created:

```ts
const bound = createSchemaBoundGraphAdapter({
  store,
  schema: [post],
  options: {
    onMutation: event => {
      // One event per write, also when nothing changed.
      // { kind: 'ingest', bucketKeys, startedAtMs, endedAtMs, durationMs }
      // { kind: 'entity.merge',  bucketKey, id, changed }
      // { kind: 'relation.ops',  bucketKey, id, relationPath, changed }
      // { kind: 'entity.delete', bucketKey, id, deleted }
    },
    onDeleteCascade: ({ bucketKey, id }) => {
      // Called after `crud.remove({ bucketKey, id, cascade: true })` removed
      // an entity. Remove what belonged to it here; nothing else is removed
      // for you.
    }
  }
});
```

`changed` tells whether a write changed anything that is stored. It is
`false` when the values were there already.

## TypeScript

### Let the schema keep its inferred type

Everything is typed from the type of the schema you pass in: bucket keys,
entity types, relation paths, results.

```ts
const bound = createSchemaBoundGraphAdapter({ store, schema: [post] });

bound.graph.selectors.entityAtom('posts', 'p1');
// Atom<{ id: string; title: string; comments: string[]; … } | undefined>

bound.graph.selectors.entityFieldsAtom('posts', 'p1');
// Atom<{ id: string; title: string; … } | undefined>     no `comments`

bound.graph.selectors.linkedEntityAtom('posts', 'p1');
// Atom<{ id: string; title: string; author: …; comments: …; … } | undefined>
//   author:   an atom of a user
//   comments: an atom of a list of atoms of comments

// The name of that type, for the props of a component:
type Buckets = GraphBucketMapFromSchema<[typeof post]>;
type PostAtom = LinkedAtomOf<Buckets, 'posts'>;

bound.graph.relationOps.appendIds({
  bucketKey: 'posts',
  id: 'p1',
  relationPath: 'comments', // only the list relations of posts are accepted
  ids: ['c1']
});
```

Typing a schema as the general `SchemaNode` throws that away. The code runs
the same, but the compiler only knows "some schema" and accepts every bucket
key and relation path:

```ts
import type { SchemaNode } from 'jotai-entities';

// The parameter is typed `SchemaNode`, so the specific type is lost here.
const load = (wide: SchemaNode) => normalize(posts, wide);
// load([post]).result => EntityId | object | undefined
```

A helper of your own that takes a schema should therefore be generic:
`<S extends SchemaNode>(schema: S) => …`, not `(schema: SchemaNode) => …`.

### With a schema of the builder notation

See [Name the types](#name-the-types).

### Interfaces and type aliases

In a few places an object type declared as an `interface` is rejected where
the same shape declared as a `type` is accepted. This is a TypeScript rule
about index signatures. Where it applies and what to do:
[docs/issues/interfaces-rejected-by-index-signatures.md](docs/issues/interfaces-rejected-by-index-signatures.md).

## Debugging

`graph.debug` shows what the adapter holds:

```ts
graph.debug.logEntityAtoms('posts'); // the stored posts, to the console
graph.debug.verifyEntityAtoms('posts'); // { ok, violations, summary }

// Called right away with the current value, then on every change.
const stop = graph.debug.subscribeEntity('posts', 'p1', value => {
  console.log('posts/p1 is now', value);
});

stop();
```

## Why this exists

### Server data is nested, and the same thing is in it many times

An answer from a server looks like the screen it was made for. A post carries
its author and its comments, and every comment carries its author again:

```
GET /posts

[
  {
    id: 'p1',
    title: 'Hello world',
    author: { id: 'u1', name: 'Ada' },                                  ◀─ Ada
    comments: [
      { id: 'c1', body: 'Nice!',  author: { id: 'u1', name: 'Ada' } },  ◀─ Ada again
      { id: 'c2', body: 'Agreed', author: { id: 'u2', name: 'Bob' } }
    ]
  }
]
```

Ada is in this one answer twice, and she is in every other answer that
mentions her.

There are three obvious ways to keep such data in a Jotai app. Each one fixes
the one before it and runs into something else. The numbers below are
measured with 100 posts, 200 comments and 10 users, and one reader for each
of them.

### First try: keep it the way it arrives

```ts
const postsAtom = atom<Post[]>([]);
```

Nothing to learn, and a component gets what the server sent. Then Ada
changes her name:

```ts
const renameUser = (id: string, name: string) => {
  const rename = (user: User) => (user.id === id ? { ...user, name } : user);

  store.set(postsAtom, posts =>
    posts.map(post => ({
      ...post,
      author: rename(post.author),
      comments: post.comments.map(comment => ({
        ...comment,
        author: rename(comment.author)
      }))
    }))
  );
};
```

- **There is no single place for Ada.** Every place she appears in has to be
  found and changed: here, and in every other atom that mentions her.
- **Everything comes out new.** 30 of the 100 posts mention Ada. All 100 post
  components are notified.

### Second try: normalize it, and keep the result in one atom

The known way out is to normalize: keep every entity once, in a bucket for
its kind, and let the others refer to it by id.

```
nested, as it arrives                  flat, as it is kept

post p1                                posts     p1  { title: 'Hello world', author: u1, comments: [c1, c2] }
 ├─ author ─── Ada                     comments  c1  { body: 'Nice!',  author: u1 }
 └─ comments                                     c2  { body: 'Agreed', author: u2 }
     ├─ c1 ─── author ─── Ada          users     u1  { name: 'Ada' }      ◀─ once
     └─ c2 ─── author ─── Bob                    u2  { name: 'Bob' }
```

```ts
const dataAtom = atom(normalize(answer, [post]));

const userAtom = (id: string) =>
  atom(get => get(dataAtom).entities.users[id]);
```

Writing got simple: Ada is in one place. Reading did not get reactive:

- **One atom is one subscription.** Every reader depends on all of the data.
  Rename Ada, and all 310 selectors run to find out that one of them has a
  new value.
- **A normalizer returns new objects on every call.** Load the same answer a
  second time and every entity is an equal object, but a different one.
  Jotai and React decide by asking "is this the same object as before?". All
  310 readers are notified, although nothing is different.

This is a place to keep data. It is not a reactive store: who gets notified
is found out by comparing everything after every write, and a plain object
from a normalizer was never made to be compared that way.

### Third try: one atom per entity, by hand

Now a write touches only the atom of what changed, which is what Jotai is
made for. And normalizing has become your job:

```ts
const atoms = new Map<string, PrimitiveAtom<object | undefined>>();

const entityAtom = (bucket: string, id: string) => {
  const key = `${bucket}/${id}`;
  let found = atoms.get(key);

  if (!found) {
    found = atom<object | undefined>(undefined);
    atoms.set(key, found);
  }

  return found;
};

const load = (answer: Post[]) => {
  const { entities } = normalize(answer, [post]);

  for (const [bucket, byId] of Object.entries(entities)) {
    for (const [id, entity] of Object.entries(byId)) {
      const target = entityAtom(bucket, id);

      // Without this comparison every load renders everything again.
      if (!isEqual(store.get(target), entity)) {
        store.set(target, entity);
      }
    }
  }
};
```

This works: one reader is notified for the rename, none for the same answer
again. But it is only loading. Adding a comment is the same steps once more
(store the comment, store its author, add the id to the post's list unless
it is there). So is removing one, and so is every other create, update and
delete. It is the same code each time, and each time it can go slightly
wrong. And this version still leaves out:

- the order of the posts, which no entity holds;
- a post's title and its list of comments are one object, so a new comment
  notifies the component that only shows the title;
- a removed entity stays in the map for good.

### What this library does

It is the third try, written once and driven by the schema you describe your
data with. It takes the nested answer apart, keeps every piece in an atom of
its own, and replaces a piece only when its content really changed.

![The normalized data of the example, and which parts of it are an atom. One root atom holds three bucket atoms: posts, comments and users. A bucket atom holds its entities under their ids. Post p1 is kept as a fields atom with its id, its title and the id of its author, and a list atom with the ids of its comments. Each comment and each user is kept in one fields atom. An id that points at another entity is plain data inside an atom. The whole post is not stored; it is put together when a component reads it.](docs/images/normalized-data-and-atoms.svg)

The routines become one call each:

```ts
ingest(answer); // load, or load again

graph.crud.update({
  bucketKey: 'users',
  id: 'u1',
  partial: { name: 'Ada L.' }
});

graph.relationOps.appendIds({
  bucketKey: 'posts',
  id: 'p1',
  relationPath: 'comments',
  ids: ['c3']
});
```

The same measurement for all four:

| The data is kept | Ada changes her name | The same answer arrives again |
| --- | --- | --- |
| nested, in one atom | 100 of 100 posts notified | 100 of 100 |
| normalized, in one atom | 1 of 310 notified, after all 310 selectors ran | 310 of 310 |
| one atom per entity, by hand | 1 of 310 | 0 of 310, if you wrote the comparison |
| with this library | 1 of 310 | 0 of 310 |

And for the example above:

| What happens | What changes | What renders |
| --- | --- | --- |
| a comment is added | only the list atom of `p1` | only the component that shows the comments of `p1` |
| Ada changes her name | only the fields atom of `u1` | the components that show Ada |
| the same answer arrives again | nothing | nothing |

Two things you can rely on:

1. **The same piece always gives the same atom.** You can ask for an atom on
   every render.
2. **A piece that did not change keeps its value and notifies nobody.**
   Writing data that is already stored re-renders nothing.

## Further reading

- [docs/architecture.md](docs/architecture.md): how the library is built, how
  entities are stored, and what it keeps in memory.
- [docs/two-ways-to-read.md](docs/two-ways-to-read.md): `denormalize`
  makes a copy, `linkedEntityAtom` gives views; what each works on, and why
  a relation can be an atom.
- [docs/first-use-and-locking.md](docs/first-use-and-locking.md): when a
  schema is locked, what its first use does, and why a schema that has data
  cannot change without a migration.

## Development

- `pnpm typecheck`
- `pnpm test`
- `pnpm build`
