# Two ways to read: a copy, or views

Stored data is flat: every entity once, and every relation as an id. There
are two ways to read it with the relations followed. `denormalize` makes a
copy. `linkedEntityAtom` gives views.

This document says what each of them does, on which layer it works, and why
a view can hand out atoms where the copy holds objects.

## In short

1. **`denormalize` works on plain data.** It takes a payload, follows every
   relation in one call, and gives one tree of plain objects. That tree is
   a copy: it does not follow later changes.
2. **`linkedEntityAtom` works on the store.** It gives one atom per entity.
   Its value is a view: the entity as it is stored, with each relation
   exchanged for the atom of what it leads to.
3. **The two never touch.** They share one thing, the schema plan, which
   tells both which fields are relations and where they lead.
4. **A view is one slice of `denormalize`.** Both follow the same
   relations, by the same plan. `denormalize` follows all of them in one
   call. A view does one step of that: it resolves the relations of one
   entity, one level deep, and hands out an atom for each. Reading every
   atom walks the tree `denormalize` would have built.

## The example

Every code block below uses these types, these schemas and this data.

```ts
import { atom, createStore } from 'jotai/vanilla';
import { denormalize, schema } from 'jotai-entities';
import { createSchemaBoundGraphAdapter } from 'jotai-entities/adapter';

type User = { id: string; name: string };
type Comment = { id: string; body: string; author: User };
type Post = { id: string; title: string; author: User; comments: Comment[] };

const user = schema<User>().entity('users');
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  comments: [comment]
});

const store = createStore();
const { graph, ingest } = createSchemaBoundGraphAdapter({
  store,
  schema: [post]
});

// Ada wrote the post, and its one comment.
const payload = ingest([
  {
    id: 'p1',
    title: 'Hello world',
    author: { id: 'u1', name: 'Ada' },
    comments: [{ id: 'c1', body: 'Nice!', author: { id: 'u1', name: 'Ada' } }]
  }
]);
```

`ingest` stores the data and hands back what it stored, as a payload:
`payload.result` is `['p1']`, and `payload.entities` holds the three
buckets `posts`, `comments` and `users`.

## A copy, or views

![Two lanes side by side that share only the schema plan. Left: denormalize works on a payload of plain data, follows every relation in one call, and gives one nested tree of plain objects, a copy, for code that runs once. Right: linkedEntityAtom works on the store and gives one derived atom per entity, a view whose relations are atoms, read by components. After a later change the copy stays as it was, and only the affected view is renewed.](images/two-ways-to-read.svg)

The left lane as code. It needs no store:

```ts
const copy = denormalize(payload.result, [post], payload.entities);

copy[0]?.title;                      // 'Hello world'
copy[0]?.author.name;                // 'Ada'
copy[0]?.comments[0]?.author.name;   // 'Ada'
```

The right lane as code. Nothing is followed until it is read:

```ts
const postAtom = graph.selectors.linkedEntityAtom('posts', 'p1');
const view = store.get(postAtom);

view?.title;                         // 'Hello world'
view?.author;                        // an atom, not a user

const author = view && store.get(view.author);
author?.name;                        // 'Ada'
```

What happens to each when the store changes afterwards:

```ts
graph.crud.update({
  bucketKey: 'users',
  id: 'u1',
  partial: { name: 'Ada L.' }
});

copy[0]?.author.name;                // 'Ada': the copy stays as it was

store.get(postAtom) === view;        // true: the post did not change
view && store.get(view.author)?.name; // 'Ada L.': the user did
```

| | `denormalize` | `linkedEntityAtom` |
| --- | --- | --- |
| reads from | a payload: plain data | the store: atoms |
| gives | a copy: one tree of plain objects | a view per entity: relations are atoms |
| when the work is done | all of it, in the call | one entity at a time, when it is read |
| after a change | the copy is out of date | the view of what changed is renewed |
| needs a store | no | yes |

Why "view" is the right word: a linked entity stores nothing. It is the
stored entity, shown with each relation id as the atom it leads to. Change
the store and the view follows; there is nothing in it to go out of date.

Seen from `denormalize`, a view is one slice of its work. Where
`denormalize` goes on into the related entity, the view stops and hands
out an atom. The next slice is cut only when that atom is read.

## Why a relation can be an atom

![Three columns: stored atoms, views and components, with one row each for a user, a post and the list of the post. Every view reads its own stored piece, and every component reads one view. The view of the post holds the atoms of the user view and of the list view and does not read them. Ada is renamed: the stored user changes, the user view is worked out again, and UserName renders. The post and its list are untouched, and their components do not render.](images/relations-as-atoms.svg)

The picture has two kinds of arrow, and the difference between them is the
whole idea.

1. **A solid arrow is a read.** The view of the post reads `posts/p1` and
   nothing else. Whoever reads something is told when it changes.
2. **A dashed arrow is holding.** The view of the post holds the atom of
   the user. An atom is a handle: it names where Ada is, and does not
   contain her. Holding a handle is not reading it, so nothing is told
   along a dashed arrow.

So when Ada is renamed, only the top row runs: her stored fields change,
her view is worked out again, and the components that read her view
render. The view of the post never read her. It holds the same handle as
before, so its value is the same, and its component is left alone.

Three properties make this safe:

| Property | What follows from it |
| --- | --- |
| The same entity always gives the same atom. | The handle inside the post never has to be exchanged when Ada changes. |
| The atom exists before the entity does. | A relation to a user that is not loaded can be handed out. Its reader renders when the user arrives. |
| Following a handle is a read of its own. | A user can point at a contact list that points back at her. Nothing runs in a circle, because a step is taken only when somebody asks. |

With plain nested objects there is no dashed arrow. Ada's data sits inside
the post's value, so every arrow is a read, and a change at the bottom
gives everything above it a new value. Measured in a model of 1,000 posts
with five comments each, all by one author: renaming that author told
6,002 readers when relations were plain objects, and one when they were
atoms.

## Plain data in a component

A component that wants plain nested data builds it on the views, to the
depth it shows. That is one derived atom:

```ts
const postCardAtom = atom(get => {
  const linked = get(graph.selectors.linkedEntityAtom('posts', 'p1'));
  if (linked === undefined) {
    return undefined;
  }

  return {
    title: linked.title,
    author: get(linked.author),
    comments: (get(linked.comments) ?? []).map(commentAtom => get(commentAtom))
  };
});

const card = store.get(postCardAtom);

card?.author?.name;                  // 'Ada L.'
card?.comments[0]?.body;             // 'Nice!'
```

Here the dashed arrows are turned into solid ones on purpose, for exactly
what the component shows. It is told when the post, its author or one of
its comments changes. One level further down nothing was read: the author
of a comment is still an atom inside the card, and a component that shows
it reads that atom itself.

## Which one

| You need | Use |
| --- | --- |
| the whole tree once: to send it, export it, or start a form | `denormalize` |
| to show data in components, and follow changes | `linkedEntityAtom`, and pass the atoms on |
| plain nested data in one component | an atom of your own that reads the views to the depth it shows |
