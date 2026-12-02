# The first use of a schema, and why it locks

A schema can be changed with `define` until it is used for the first time.
The first use locks it. From then on its relations stay as they are.

This document says what the lock does, what the first use is, and why the
lock is needed.

## In short

1. **A schema has two phases.** Open: `define` may add relations. Locked:
   the relations are final.
2. **The first use is the border between them.** Creating an adapter is a
   first use. So is the first `normalize` or `denormalize`.
3. **The lock protects the data.** Data is stored in the shape the schema
   gives it. A schema that changed afterwards would no longer describe the
   data that is already there.

## The example

Every code block below uses these types, these schemas and this data.

```ts
import { createStore } from 'jotai/vanilla';
import { denormalize, normalize, schema } from 'jotai-entities';
import { createSchemaBoundGraphAdapter } from 'jotai-entities/adapter';

type User = { id: string; name: string };
type Comment = { id: string; text: string };
type Tag = { id: string; label: string };
type Post = {
  id: string;
  title: string;
  author: User;
  comments: Comment[];
  tags: Tag[];
};

const user = schema<User>().entity('users');
const comment = schema<Comment>().entity('comments');
const tag = schema<Tag>().entity('tags');
const post = schema<Post>().entity('posts');

const data: Post[] = [
  {
    id: 'p1',
    title: 'Hello world',
    author: { id: 'u1', name: 'Ada' },
    comments: [{ id: 'c1', text: 'Nice!' }],
    tags: []
  }
];
```

`post` starts without relations. They are added with `define` in the next
section.

## The lock

![One sequence between app code, a schema and an adapter. A define that adds a relation before the adapter exists runs. Creating the adapter locks the schema. A define that adds a relation after that is rejected with a TypeError, before the first ingest and after it.](images/schema-locked-at-first-use.svg)

The same sequence as code:

```ts
post.define({ author: user });        // define A: runs

const store = createStore();
const bound = createSchemaBoundGraphAdapter({ store, schema: [post] });
                                      // the first use: `post` is locked

post.define({ tags: [tag] });         // define B: TypeError

bound.ingest(data);

post.define({ comments: [comment] }); // define C: TypeError
```

1. **`define A` runs.** Nothing has used `post` yet, so `author` is added.
2. **Creating the adapter locks `post`.** This is its first use. No data is
   loaded at this point: the lock does not wait for data.
3. **`define B` is rejected.** It would add `tags` to a locked schema. It
   throws a `TypeError` and changes nothing.
4. **`define C` is rejected in the same way.** That data was loaded in
   between makes no difference.

What a `define` does in each phase:

| The `define` | On an open schema | On a locked schema |
| --- | --- | --- |
| adds a relation | runs | `TypeError` |
| removes a relation | runs | `TypeError` |
| points a relation at another schema | runs | `TypeError` |
| repeats the relations the schema has | runs | passes, changes nothing |

The error names the bucket and what would have changed. For `define C`:

```
TypeError: Bucket "posts": its definition is locked, because the schema is
in use (added: "comments"). Define all relations before the schema is first
used.
```

Three more facts about the lock:

- **It covers every schema behind a relation.** `post` points at `user`
  through `author`, so locking `post` locks `user` as well.
- **It belongs to the schema, not to the adapter.** A schema used by two
  adapters, or by an adapter and by plain `normalize` calls, is locked for
  all of them by whichever comes first.
- **It is not taken back.**

## The first use

The first picture shows the first use as one arrow. This one shows what
happens inside it, and that it happens once.

In the picture `feed` stands for the schema that is passed in. Here it is
`[post]`, a list of posts. The library calls the schema that is passed in
the root.

![Two sequences. With an adapter: creating the adapter prepares the root, which compiles it and locks the schemas; the later normalize and denormalize calls find the prepared root and only walk the data. Without an adapter: the first normalize call prepares the root, and the later denormalize call finds it.](images/root-prepared-once.svg)

Every call that takes a schema first asks for its root to be prepared
(`prepareSchemasOf` in the picture). There are two answers:

| Answer | When | What happens |
| --- | --- | --- |
| "compiled, locked" | the first time this root is seen | the work below is done, and the result is kept |
| "found" | every time after that | the kept result is handed out; nothing else happens |

The work of the first time:

1. Every schema the root reaches is locked.
2. The relations of each of those schemas are worked out, once, and kept on
   the schema. This is what "compiled" means.

Where the first time falls:

- **With an adapter:** when the adapter is created. Loading and reading
  afterwards only walk the data.
- **Without an adapter:** in the first `normalize` or `denormalize` call
  with that root. Every later call only walks the data.

Without an adapter, as code:

```ts
const feed = [post];

const { result, entities } = normalize(data, feed);  // the first use
const back = denormalize(result, feed, entities);    // found
```

A root is recognised by its object. `feed` is one object, so the second
call finds it. Writing `[post]` in each call would pass a new array every
time; the schemas stay locked, but the root itself is prepared again at
each call. Keep such a root in a constant.

## Why the lock is needed

The stored form of an entity depends on the relations of its schema. Take
the post from the example and normalize it under two definitions.

With `comments` not declared as a relation, the comment stays inside the
post, and there is no bucket for comments:

```ts
{
  users: { u1: { id: 'u1', name: 'Ada' } },
  posts: {
    p1: {
      id: 'p1', title: 'Hello world', author: 'u1',
      comments: [{ id: 'c1', text: 'Nice!' }],
      tags: []
    }
  }
}
```

With `comments: [comment]` declared, the comment is an entity of its own
and the post holds its id:

```ts
{
  users: { u1: { id: 'u1', name: 'Ada' } },
  comments: { c1: { id: 'c1', text: 'Nice!' } },
  posts: {
    p1: {
      id: 'p1', title: 'Hello world', author: 'u1',
      comments: ['c1'],
      tags: []
    }
  }
}
```

`define C` above asks for exactly this change, after the first form was
stored. If it were allowed:

1. **The stored data would keep the old shape.** Nothing rewrites it. The
   post that is already there still holds the comment as a copy inside
   itself.
2. **New data would get the new shape.** A post loaded afterwards puts its
   comments into the `comments` bucket.
3. **The two would not meet.** Comment `c1` exists as a copy inside the old
   post and is missing from the bucket. An edit to the comment does not
   reach that copy, and a component that asks for comment `c1` finds
   nothing.

That explains `define C`. `define B` is rejected although no data exists
yet, for two reasons:

1. **The library cannot always know whether data exists.** `normalize` and
   `denormalize` work without a store. The data they produced is in the
   hands of the caller.
2. **The relations are worked out once, at the first use.** The adapter and
   both functions read that one result. A relation added later would not be
   in it.

So there is one border that holds everywhere: a schema is complete before
it is used, and does not change afterwards. The lock turns a silent
half-change into an error at the line that asks for it.

## Changing a schema that already has data

Data that was normalized before a change does not fit the changed schema.
Using it again takes a migration step first: the existing data is brought
into the new shape, and only then is the new schema used. It is the same
idea as a database migration.

This holds for every change of the relations, with or without the lock.
The lock only makes sure the step is not skipped by accident. How such a
step looks is not part of this document.

## What to do

1. **Define all relations before the first use.** That means before an
   adapter is created over the schema, and before the first `normalize` or
   `denormalize` that reaches it.
2. **Run set-up code first.** Two schemas that point at each other are
   completed with `define` after both exist. Where that happens in a
   function of its own, call it before the first adapter is created.
3. **Do not change the relations of a schema in a running app.** A schema
   with other relations is another schema, and its data needs a migration.
