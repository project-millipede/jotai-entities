# A typed walk for `normalize` and `denormalize`: the standalone part

State on 2026-11-29. It began as an experiment and is now two features,
each committed on a branch of its own: `feature/typed-walk` for part 1
and, created from it, `feature/typed-walk-adapter` for part 2. Both stand
beside today's engine. Nothing of the engine is replaced, and nothing is
exported from the package. Whether the typed walk ever replaces the
engine is not decided.

The typed walk is kept in two parts that build on each other:

| Part | Document | Branch | Commit | What |
| --- | --- | --- | --- | --- |
| 1 | this file | `feature/typed-walk` | `b86a616` | `normalize` and `denormalize` on typed steps. No store, no adapter, no Jotai |
| 2 | `typed-walk-2-adapter.md` | `feature/typed-walk-adapter` | `6885ff0` | the adapter on top of part 1 |

Part 1 stands by itself. Part 2 needs part 1: its branch was created
from the branch of part 1.

The code of this part adds six files and changes none:

| File | What |
| --- | --- |
| `src/normalizer/typed-walk.ts` | the typed walk, writing and reading. It imports the normalizer's types, its id check and one guard, and nothing else |
| `src/tests/normalizer/typed-walk-roundtrip.spec.ts` | against the real engine: same output, typed results, there and back |
| `src/tests/normalizer/typed-walk-consumer.spec.ts` | the schema shapes of the consumer app, written without a type: a comment with comments, a user and a contact list pointing at each other, and data that contains itself |
| `src/tests/normalizer/typed-walk-short.spec.ts` | a schema that points at itself, written without a type |
| `src/tests/normalizer/typed-walk-proofs.spec.ts` | the open points: relations inside plain objects, a circle of three, relations to unrelated schemas, "some schema", and that a schema is complete when it is created |
| `src/tests/shared/forget-field.ts` | a test helper: deletes a field of an object in a way the compiler accepts. Used by the tests of the last point |

To look at it: `git switch feature/typed-walk`, then `pnpm typecheck`
and `pnpm test`. The change by itself is `git show b86a616`.

## The question

`normalize` and `denormalize` promise the caller a type worked out from the
schema. Inside the function body the compiler cannot confirm that the
returned value has that type, so each function carries one unchecked
statement: today an overload, originally a cast.

The question was whether there is a form with no unchecked statement.

## Why the statement is there

1. The caller's type depends on the type of the schema.
2. At a call the schema is known. Inside the body it is a type parameter:
   "some schema".
3. For a type worked out from a type parameter the compiler accepts no
   value, a correct one included (TS2322).
4. Checking the schema or the plan node at run time narrows the value,
   never the type parameter.

The type is lost at one place: the loop of the entity step
(`walkEntity` in `src/normalizer/entity-walk.ts`), which replaces relation
fields by name, with names that are data.

## What was tried and refused

All with TypeScript 7.0.2 and 6.0.3; the two agreed on every case.

| Attempt | Result |
| --- | --- |
| narrowing the schema with the guards of `SchemaNode` | refused in every branch |
| `SchemaNode` itself in place of the type parameter | compiles, the caller gets wide types |
| a plan that carries the schema's type in a type-only field | the type travels, the value is still refused |
| a narrower return type of `follow` | refused |
| inferring the return type at `follow` | gives `unknown`, or is refused |
| a reader passed by the caller (a fourth argument) | compiles; rejected, see below |
| a depth counter in the type engine | no limit both quiets the compiler and keeps real schemas |

The reader came as a proposal from outside. It moved the unchecked
statement to every caller, made every data type be written a second time by
hand, and lost "one object per entity" and the ending on data that contains
itself. It was rejected for that.

## What was found on the way and is in the working tree

`NormalizedEntities` states that it is `Entities`
(`extends infer Buckets extends Entities`). With the schema as a type
parameter the compiler takes that bound and no longer fails with TS2321
(excessive stack depth). One new type test covers it.

## What makes a body checkable

1. **A result type that is worked out, not given.** Plain fields come from
   the declared type, relation fields from the steps.
2. **No conditional type in the types the body works with.** Only mapped
   types and indexed access.
3. **Required and optional exactly as declared.** The field list is taken
   from the declared type; only the value types are exchanged.
4. **Typed field names from a check.** A type guard around
   `Object.hasOwn`. (`for...in` gives typed keys from the language itself,
   but only over a value whose type is a type parameter.)
5. **A look-up that throws** when an entity is not stored. That is what
   makes `author: User` true on reading.

## The typed walk

A schema carries a typed step. `in` is the stored form, `out` the nested
form, `Needs` the buckets the step reads from and writes to.

```ts
interface Typed<P extends { in: unknown; out: unknown }, Needs> {
  resolve: (value: P['in'], source: Needs, walk: object) => P['out']; // read
  store: (value: P['out'], sink: Needs, walk: object) => P['in'];     // write
  addBuckets: (target: Partial<Needs>, names: Set<string>, done: Set<object>) => void;
}
```

The interface has one more type parameter, a mark that exists in the
types only: the buckets a step creates apart from "self". It is explained
where it was needed, below.

These three functions are everything a step has in this part. Part 2 adds
what the adapter asks of a step: two more functions and a second mark.

The two public functions, complete:

```ts
export const denormalizeTyped = <P extends Pair, Needs>(
  input: P['in'],
  root: Typed<P, Needs>,
  entities: Needs
): P['out'] => root.resolve(input, entities, {});

export const normalizeTyped = <
  P extends Pair,
  Needs extends object,
  Buckets extends Needs
>(
  input: P['out'],
  root: Typed<P, Needs, Buckets>
): { result: P['in']; entities: Buckets } => {
  const target: Partial<Buckets> = {};
  const names = new Set<string>();
  root.addBuckets(target, names, new Set<object>());

  if (!hasBuckets<Buckets>(target, names)) {
    throw new TypeError('A bucket the schema names was not created.');
  }

  const result = root.store(input, target, {});

  return { result, entities: target };
};
```

Writing asks for a step that creates every bucket it needs
(`Buckets extends Needs`) and hands back the buckets the step creates.
Why, and what it closes: "The third soft spot, closed", below.

The file holds no cast, no overload, no `any` and no non-null mark.

## Today and with the typed walk, side by side

Both forms open with `schema<Type>()`. Its function has the name of
the library's own, because it stands for it; it is exported from
`src/normalizer/typed-walk.ts`, the library's from `src/normalizer`. Its
tests need both and import the library's one as `realSchema`. (An earlier
state called its function `nested`.)

### A schema without a circle

Today:

```ts
const user = schema<User>().entity('users');
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  reviewer: user,
  comments: [comment]
});

const { result, entities } = normalize(posts, [post]);
const back = denormalize(result, [post], entities); // Post[]
```

With the typed walk:

```ts
const user = schema<User>().entity('users', {});
const comment = schema<Comment>().entity('comments', { author: user });
const post = schema<Post>().entity('posts', {
  author: user,
  reviewer: user,
  comments: listOf(comment)
});

const { result, entities } = normalizeTyped(posts, listOf(post));
const back: Post[] = denormalizeTyped(result, listOf(post), entities);
```

The one difference a user sees: `[comment]` and `[post]` become
`listOf(comment)` and `listOf(post)`.

### Schemas in a circle

Today, one line each, and nothing else is written:

```ts
const comment = schema<Comment>()
  .entity('comments', { commenter: user })
  .define(self => ({ comments: [self] }));

const user = schema<User>().entity('users');
const contactList = schema<ContactList>().entity('contactLists', {
  contacts: [user]
});
const userWithContacts = user.define({ contactList });
```

With the typed walk a circle is written with `entityWithSelf`, and no type is
written. The two sections below show it: a schema that points at itself,
and two schemas that point at each other.

A form that came first was dropped on 2026-11-28: every schema in the
circle as a variable with a written type, and the schema that is declared
later reached through a late look-up, `lazy(() => contactList)`.

1. The caller had to write the stored types by hand, and name the
   relation fields a second time in them.
2. Two schemas typed this way could each state a bucket that neither
   creates, each accepted on the strength of the other. See "The third
   soft spot, closed".
3. `lazy` is still in the source, for `entityWithSelf` only. It is not
   handed out to callers and states nothing about buckets.

### The short notation for a schema that points at itself

The question: can the typed walk reach today's one-liner, with no
unchecked statement?

```ts
const comment = schema<Comment>()
  .entity('comments', { commenter: user })
  .define(self => ({ comments: [self] }));
```

Yes. It is in the saved diff:

```ts
const comment = schema<Comment>().entityWithSelf(
  'comments',
  { commenter: user },
  self => ({ comments: listOf(self) })
);
```

No type is written, and the library holds no unchecked statement. Against
the real engine: same result, same buckets, the bucket typed (the comments
of a comment are `string[]`), three levels of comments read back typed.

How it got there:

| Form | Result |
| --- | --- |
| the entity handed to its own steps as it is | refused at one line: a step that hands out the worked-out type is not accepted as a step that hands out the declared type |
| one cast at that line | refused (TS2352) |
| the statement made through `unknown` | compiles, but is unchecked twice over |
| **evidence taken from the call** | compiles, nothing unchecked |

The gap: the steps are written before the entity's worked-out type exists,
so `self` is typed with the declared type. The finished entity hands
out the worked-out type. For a concrete schema the two agree; inside the
library the compiler cannot see it. At a call it can. So the method asks
for it there, through the type of `this`:

```ts
same<Value>(value: Value): Value {
  return value;
}

entityWithSelf<…>(
  this: SchemaBuilder<Input> & {
    same: (step: WorkedStep<…>) => DeclaredStep<…>;
  },
  …
) {
  const asDeclared: (step: WorkedStep<…>) => DeclaredStep<…> = this.same;
  …
  slot.step = asDeclared(final);
}
```

The builder holds `same`, which hands back what it is given. It fits
the asked-for type exactly when the worked-out step fits the declared one,
and the compiler checks that at every call. A relation that does not fit
(one thread where a list of threads is declared) is refused at the call.

Three things it needs:

1. **Two groups of relations.** The ones to other schemas are an object;
   the ones that lead back are a function. In one function together the
   compiler no longer works out the caller's types.
2. **A method of its own.** Letting `entity()` hand out an object with
   a `withSelf` method broke the working-out of types at every call.
3. **A function that is generic in what "self" reads from**, so that
   the library can hand it the real buckets.

### The short notation for two schemas that point at each other

Today:

```ts
const user = schema<User>().entity('users');
const contactList = schema<ContactList>().entity('contactLists', {
  contacts: [user]
});
const userWithContacts = user.define({ contactList });
```

With the typed walk, no type written and nothing unchecked in the library:

```ts
// A user has a contact list, whose contacts are users again.
const user = schema<User>().entityWithSelf('users', {}, self => ({
  contactList: schema<ContactList>().entity('contactLists', {
    contacts: listOf(self)
  })
}));
// The contact list as a schema of its own.
const contactList = schema<ContactList>().entity('contactLists', {
  contacts: listOf(user)
});
```

The second schema is written inside the function of the first, with the
same method that serves a schema pointing at itself. Against the real
engine: same result, same buckets, both buckets typed, the result read back
typed through author, list, user, list, user. A relation that does not fit
is refused at the call.

Why this needed more than the form for one schema:

1. The function is generic in what "self" reads from, so that the
   library can hand it the real buckets later.
2. The contact list made inside it reads from two things: from "self"
   and from its own bucket.
3. When the compiler works out the types of a call from such a function,
   it blanks out the function's own type parameter, and whatever is
   combined with it goes too. The contact list's own bucket was lost and
   the call was refused. Measured on a small case: what the result reads
   from besides "self" comes out as `unknown`.

What solves it: a mark on every step that exists in the types only.

```ts
export interface Typed<P extends Pair, Needs, Buckets = unknown> {
  readonly BUCKETS_TYPE_ANCHOR?: () => Buckets;
  …
}
```

1. It names the buckets a step creates apart from anything it reaches
   through "self". An entity's mark is its own bucket plus the marks of
   its steps; `listOf` hands the mark on; "self" has none.
2. The mark holds no "self", so it is not blanked out. From it the
   compiler works out the inner buckets.
3. Nothing sets the mark and nothing reads it. For the inner buckets it
   only tells the compiler which type to try; whether that type is right
   is then checked in the ordinary way, on the real steps.
4. Since the third soft spot was closed, the mark is also what
   `normalizeTyped` hands back. There it is taken at its word: the
   builder states it, and the compiler does not hold it against what
   `addBuckets` does.

A form tried before and dropped, because nobody can read it: one method
that takes both schemas at once (two keys, two relation objects, two
functions). It worked, and is not in the saved diff.

Limit of the mark: a step that was given a type by hand carries no mark of
its own. Used inside the function of `entityWithSelf`, it would make the
inner buckets come out wrong and the call fail.

A schema that only uses these (the `post` above) needs nothing by hand.
A first, longer form, with the stored types written out field by field and
type arguments at every call, is in `typed-walk-consumer.spec.ts`.

### Data that contains itself

Ada is in her own contact list:

```ts
const ada: User = { id: 'u1', name: 'Ada' };
ada.contactList = { id: 'l1', contacts: [ada] };
```

| | Today | With the typed walk |
| --- | --- | --- |
| writing | ends | ends, same buckets as today |
| reading | ends: `back.contactList.contacts[0] === back` | ends, the same way |

Reading ends today because the engine hands back the object it is still
building. The first form of the typed walk could not: it put the result together
from two finished parts, so there was nothing to hand back early, and
reading ended in a `RangeError`.

It does now, with one object under two types:

```ts
const relations: OutPart<Pairs> = {};
const result: Nested = Object.assign(relations, plain);
seen.set(id, result); // noted before its relations are read

resolveInto(steps, entity, relations, source, walk);
```

1. `Object.assign` hands back its first argument, typed as both parts
   together. `relations` and `result` are the same object.
2. The object is noted under its id first. An entity that is reached again
   through itself is found there and not built a second time.
3. The relations are then written through `relations`, field by field,
   each one checked.

No cast is needed. What it leans on is the leniency noted further down:
the object counts as complete while its relations are still being read.

### An id that is not stored

```ts
const entities = { posts: { p1: { id: 'p1', title: 'A', author: 'u1', comments: [] } }, users: {}, comments: {} };
```

| | Result |
| --- | --- |
| today, `denormalize('p1', post, entities)` | `{ id: 'p1', title: 'A', author: undefined, comments: [] }`, typed `Post` |
| the typed walk, `denormalizeTyped('p1', post, entities)` | `TypeError: Bucket "users": no entity is stored under "u1".` |

## A schema is complete when it is created

A typed schema has no `define` and no lock. Both follow from one fact: it
cannot change after the line that creates it.

### Why there is no `define`

`define` changes a schema that already exists and returns the same object
under a wider type. The compiler cannot be told that without a cast, and
today's `define` has one. It also leaves the first name with a type that
is no longer true. Measured on `main`:

```ts
const user = schema<User>().entity('users');
const contactList = schema<ContactList>().entity('contactLists', {
  contacts: [user]
});
const userWithContacts = user.define({ contactList });

const { entities } = normalize(ada, user); // through the first name
```

| | The type of `user` says | At run time |
| --- | --- | --- |
| `user` and `userWithContacts` | two values | one object |
| `entities.users['u1'].contactList` | a `ContactList` object | `'l1'`, an id |
| `entities.contactLists` | no such bucket | `{ l1: { … } }` |

A typed step carries its types in its functions (`in`, `out`, `Needs`).
A relation added later would change all three. There are three ways to do
that:

| Way | Result |
| --- | --- |
| change the object, state the new type by a cast | today's `define`; an unchecked statement |
| make a new step with the relation | sound, but the other schema still holds the old step, so a circle is not closed |
| know all relations when the schema is created | what the typed walk does, with `entityWithSelf` for circles |

### Why there is no lock

The lock of today's engine stops a `define` that would change a schema in
use. Without `define` there is nothing to stop.

| | Today's engine | The typed walk |
| --- | --- | --- |
| when the relations are settled | at the first use | when the schema is created |
| what could change them afterwards | `define` | nothing in the API |
| what stops that | the lock: `define` throws | the schema has one type from the start |
| work done once at the first use | the plan is compiled | none; the steps are the plan |

One check is tied to a moment: inside the function of `entityWithSelf`
the entity can be put into a relation, not walked. Walking it there
throws `Bucket "…": used before it was complete.`

### The schema keeps its own copy of its relations

A schema reads its relations at every walk. If it read the object the
caller wrote, a later change to that object would change what the schema
stores. The compiler refuses a relation that is added to the object. It
accepts a function that sees a required field as optional and deletes it:

```ts
const forget = (given: { comments?: unknown }) => {
  delete given.comments;
};

const relations = { author: user, comments: listOf(comment) };
const post = schema<Post>().entity('posts', relations);

forget(relations); // accepted, although `comments` is required above
```

So every relations object is copied where it enters the library:

```ts
const copyRelations = <Relations extends object>(
  relations: Relations
): Relations => ({ ...relations });
```

It is called in `entity`, in `object`, and twice in `entityWithSelf`: for
the object that is given and for the object the function hands back.

1. The copy is one level deep, and that is enough. A nested part is a
   schema of its own (`object`) and is copied when it is created; a list
   (`listOf`) holds the schema it was given, not an object.
2. The schemas inside are not copied. A schema has to stay one object
   wherever it is used: it is what recognises an entity it has already
   built or stored in a walk.
3. No cast was needed.

Held against today's engine, which has the same copy in its constructor
(`this.currentDefinition = { ...definition }`). The definition object is
changed after the schema was created:

| The change | Today's engine | Typed walk |
| --- | --- | --- |
| at the top level (`comments` removed) | no effect | no effect |
| in a nested part (`meta.editors` removed), before the first use | takes effect | no effect |
| in a nested part, after the first use | no effect; the plan is compiled by then | no effect |

Today a nested part stays shared with the caller until the first use
compiles the plan. The typed walk has no such window.

Three tests pin it, each failing without the copy: an entity keeps the
relations it was created with; a plain object with relations keeps them
too; an entity with relations to itself keeps both groups.

## Measured against the real engine

35 tests in the four test files of this part pass. On `main` at
`771a60b`, which has 379 tests, the whole suite then has 414. Both
TypeScript versions report no error in any of its files. (With part 2
applied as well: 46 tests of the typed walk and 425 in all.)

| | Result |
| --- | --- |
| `normalizeTyped` against `normalize`, same data | same result, same buckets |
| written by one engine, read by the other | works both ways |
| `author` required, `reviewer` optional | kept exactly |
| the result of reading used as the declared type | accepted |
| the buckets typed: `entities.posts['p1']?.author` | `string \| undefined` |
| an entity used in two places, on reading | one object |
| an entity that comes twice, on writing | stored once, the later copy wins |
| an id that is not a string | refused, by the engine's own `assertEntityId` |
| a wrong handle, missing buckets, a wrong input shape | reported at the call |

Time on 10,000 posts, each with an author and three comments, on the first
form of the typed walk:

| | Real engine | Typed walk |
| --- | --- | --- |
| writing | 17.1 to 19.5 ms | 13.5 to 16.7 ms |
| reading | 8.2 to 8.7 ms | 7.5 to 9.7 ms |

Measured again on the present form, 10,000 posts with ten comments each
(100,000 comments), the middle of eleven runs, four times:

| | Real engine | Typed walk |
| --- | --- | --- |
| writing | 62.3 to 63.7 ms | 52.7 to 53.5 ms |
| reading | 29.4 to 31.7 ms | 27.5 to 28.9 ms |

## What does not carry over

1. **The list notation `[comment]`.** Refused; a list is written
   `listOf(comment)`. A step type that accepts both forms is refused in its
   body, because telling them apart needs a conditional type.
2. **Schemas in a circle** are written with `entityWithSelf`: one that
   points at itself directly, two that point at each other with the second
   written inside the function of the first, three in a circle with the
   third inside the second. No type is written. A relation added after a
   schema was created, as `define` allows today, has no counterpart.
3. **A plain object with relations inside** names its type:
   `meta: schema<Meta>().object({ editors: listOf(user) })` for today's
   `meta: { editors: [user] }`.
4. **An id that is not stored is an error on reading.** Today it gives
   `undefined`, and a test pins that.
5. **A wrong definition is caught later, or not at all.** A list declared
   as one entity (`comments: comment`) and a plain field declared as a
   relation (`title: user`) are accepted where they are written and
   reported at the first call that uses the schema. A relation on a field
   the type does not have (`editor: user`) is not reported.
6. **The result type is worked out, not the declared one.** For a type
   parameter `T`, `Omit<T, K> & Pick<T, K>` is not assignable to `T`, so a
   value of the declared type cannot be put together from its parts.
7. **Empty buckets.** The typed walk creates every bucket the schema names,
   also one no entity went into. The real engine leaves such a bucket out,
   although its type says the bucket is there.
8. **A later copy of an entity** replaces the fields of the stored one at
   the top level. The real engine also merges plain objects inside.
9. **Inference depends on the step type being an interface.** As a type
   alias, a step given a name of its own was not recognised at a call.

## The run-time pieces, and whether types alone could do them

type-fest ships type declarations only (its package exports nothing but
`types`). It can describe a shape; it cannot run and so cannot check. A
piece kept "on the type layer only" is a statement the compiler takes on
trust, which is the cast or overload the typed walk set out to avoid.

| Piece | What it does | Without it |
| --- | --- | --- |
| `listOf(x)` | goes through a list; the same work the walk's `followList` does today, placed in the schema | `[x]` can be told from `x` only by a conditional type, and then the body is refused |
| `lazy(() => x)` | inside `entityWithSelf`: looks the entity up late for its own steps. Not handed out to callers | `define`, which needs a cast today |
| `same` | hands back what it is given; carries the evidence of `entityWithSelf` | the statement that the worked-out type is the declared one, unchecked |
| `copyRelations` | one copy of the relations object, when a schema is created | a change to the caller's object afterwards reaches the schema; the types do not see it |
| `isKeyOf` | one look per relation field: is this string a field of the steps | the keys are plain strings and cannot be used as field names |
| the look-up that throws | makes `author: User` true on reading | the non-null mark, an unchecked statement |
| `hasBuckets` | one look per bucket: was it created | the buckets are "possibly missing" for the compiler |
| `assertEntityId` | the engine's own id check | the id is `unknown` |

Two soft spots remain in "checked"; a third was found and closed:

1. `isKeyOf` and `hasBuckets` prove that a name is there. They do not see
   a field or bucket the type does not name.
2. That every required relation was set is not proven. The compiler is
   lenient towards a mapped type whose optionality comes from a type
   parameter, and accepts the object filled in the loop. Reading data that
   contains itself leans on the same leniency: an entity is noted as built
   before its relations are read.
3. Closed. A step that needs fewer buckets is accepted where more are
   offered. That is what lets steps be put together. Its edge was: seen
   through a type that names more buckets than the step has,
   `normalizeTyped` handed back a type that named buckets which were not
   created. See "The third soft spot, closed", below.

### type-fest types tried in the body

The candidates were taken from the type-fest readme (version 6.0.3), each
put where the typed walk has its own type, and the body compiled again. This was
run on the first, reading-only form of the typed walk.

| Job | type-fest type | Result |
| --- | --- | --- |
| result type: plain part and relation part together | `Simplify` | compiles |
| | `Spread` | refused in the body |
| | `Merge` | refused in the body |
| | `ObjectMerge` | refused in the body and at the calls |
| | `Modify` | refused in the body |
| | `OverrideProperties` | refused; the relation part does not meet its constraint |
| | `Except` in place of `Omit` | refused in the body |
| the notation `[x]` | `IterableElement` | refused in the body |
| | `ArrayElement` | refused in the body |
| typed keys and values of an object | `ObjectEntries` | refused without a cast; type-fest's own example uses `as ObjectEntries<…>` |
| an object filled in a loop, as complete | `UnwrapPartial` | refused |

`Simplify` is a plain mapped type, so the compiler sees through it. The
others are built from conditional types, and a conditional type over a
type parameter is what the compiler does not resolve inside a body. They
give the right type at a call; they do not make a body checkable.

## What following the typed walk would leave

Unchecked statements in the library's live source today. An earlier state
of this document counted two overloads and three casts; that left out the
adapter's overload and counted the two casts of `define` as one.

| Today | After following the typed walk |
| --- | --- |
| overload on `normalize` | gone |
| overload on `denormalize` | gone |
| two casts in `define` (`src/normalizer/entity-v2.ts`) | gone with `define`; `entityWithSelf` takes its place |
| overload on `buildGraphRuntime` (`src/adapter/core/runtime/build-adapter.ts`) | stays. It is where the adapter's string-keyed store is given the caller's bucket types, whatever the schemas look like |
| cast in `stringKeysOf` (`src/utils/type-utils.ts`) | stays. The compiled plan uses it, and so do the merge engine and the adapter's write rules |
| cast in `mergeEntityRecord` (`src/merge-v2/merge.ts`) | stays; it has nothing to do with the walks |

## The open points, tried

Five things were open after the first form of the typed walk. All five were
tried, and one defect was found on the way.

### A defect found on the way: relations to unrelated schemas

The typed walk as it was first saved refused the plainest schema with two
relations:

```ts
const order = schema<Order>().entity('orders', { customer: user, product });
// refused: `user` is not accepted where `products` is read
```

Why: every step names the buckets it reads. At a call the compiler has to
settle on one type for all steps. Where one step's buckets contain the
others', it takes that one. Where they have nothing to do with each other,
it takes one of them and refuses the rest. Every earlier test had a step
whose buckets contained the others' (`comment` reads `users` too), so it
did not show.

The fix: the steps are taken as a whole, and their buckets are put together
by a type in the signature, where the compiler does combine them.

```ts
type NeedsOf<Given> = Given[keyof Given] extends {
  resolve: (value: never, source: infer Needs, walk: object) => unknown;
} ? Needs : never;

entity<Pairs extends PairsShape<Pairs>, Key extends string, Given>(
  key: Key,
  steps: Given & Steps<Pairs, NeedsOf<Given>>
)
```

Inside the function of `entityWithSelf` the steps cannot be looked at as a
whole ("self" is blanked out). There the mark of every field is named on
its own and put together in the same way.

### 1. Relations inside plain objects

```ts
// today
const post = schema<Post>().entity('posts', {
  author: user,
  meta: { editors: [user] },
  items: [{ product }]
});

// typed walk
const post = schema<Post>().entity('posts', {
  author: user,
  meta: schema<Meta>().object({ editors: listOf(user) }),
  items: listOf(schema<Item>().object({ product }))
});
```

| | Result |
| --- | --- |
| writing, against the real engine | same result, same buckets |
| reading | the data back, equal to the real engine's |
| the stored form | typed through the plain objects: `posts['p1'].meta.editors` is `string[]`, `meta.note` stays `string` |
| a list of plain objects | works by putting `listOf` around `object` |
| a relation that does not fit | reported at the first use of the schema |
| cast, overload | none |

The cost: the plain object names its type (`schema<Meta>()`). A bare
`{ editors: … }` is refused for the same reason as `[x]`: telling a step
from an object of steps needs a conditional type.

### 2. The adapter and its registry

The adapter works, with no cast and no overload in its file. It is part 2
of the typed walk and has its own document: `typed-walk-2-adapter.md`.
A registry adapter on typed steps worked as well and was taken out
afterwards, as the library's own registry adapter was; see that document.

### 3. A schema known only as "some schema"

Generic code that walks, without `any`. A function with the type
parameters of a step compiles and keeps the caller's types. Code that only
reads needs two of them (`P`, `Needs`). Code that writes needs the third,
and says with it that the step creates what it needs:

```ts
const thereAndBack = <
  P extends Pair,
  Needs extends object,
  Buckets extends Needs
>(
  root: Typed<P, Needs, Buckets>,
  input: P['out']
): P['out'] => {
  const { result, entities } = normalizeTyped(input, root);

  return denormalizeTyped(result, root, entities);
};
```

The adapter of part 2 is written this way.

A second form, a holder for steps of any type (`SomeStep`), serves the
adapter only and is in part 2.

### 4. Reading data that contains itself

Ends, with one object per entity, as with the real engine. See "Data that
contains itself" above.

### 5. A circle of three schemas

```ts
// A team has a lead, who has a desk, which belongs to a team again.
const team = schema<Team>().entityWithSelf('teams', {}, self => ({
  lead: schema<Person>().entity('people', {
    desk: schema<Desk>().entity('desks', { team: self })
  })
}));
// The other two as schemas of their own.
const desk = schema<Desk>().entity('desks', { team });
const person = schema<Person>().entity('people', { desk });
```

| | Result |
| --- | --- |
| a tree, there and back | equal to the real engine |
| the types | worked out through the whole circle, in the buckets and in the result |
| each of the three as the root | works |
| data that goes round the circle | ends in both directions, one object per entity |

What shows here: a schema inside the circle is written twice, once inside
the first and once as a schema of its own. Both write the same bucket.

## The third soft spot, closed

Tried on 2026-11-28, after the five points above. Only types changed: the
code that runs is the same, so the measured times stand.

### What it was

A step names the buckets it needs. A step that needs fewer is accepted
where more are offered; without that, `{ customer: user, product }` could
not be put together. `normalizeTyped` handed back the buckets under the
type the step was seen through:

```ts
const wide: Typed<…, { users } & { products }> = user;   // accepted
normalizeTyped(ada, wide).entities.products['p1'];       // compiled
// TypeError: Cannot read properties of undefined (reading 'p1')
```

### The rule that closes it

A step says two things about buckets, and they go opposite ways:

| | Says | A view of the step may | Never |
| --- | --- | --- | --- |
| `Needs` | the buckets it reads from and writes to | name more | name fewer |
| `Buckets` (the mark) | the buckets it creates | name fewer | name more |

A step can be written through only where the two meet: it creates
everything it needs. That is the one line `Buckets extends Needs` in
`normalizeTyped`, and the function hands back `Buckets`.

What changed for it:

1. The mark `Buckets` was turned around. It stood where a step takes
   something in (`(buckets: Buckets) => void`); it stands where a step
   hands something out (`() => Buckets`).
2. The marks of several steps are put together field by field, because
   the compiler no longer does it by itself in that position.
3. `normalizeTyped` takes the mark as a third type parameter.

What the same rule does for the adapter (its second mark and its root)
is in part 2.

### What it gives

| | Before | Now |
| --- | --- | --- |
| a step seen as needing `products`, written through | compiles, the type names a bucket that is not there | refused |
| the same step inside another schema, written through | compiles | refused |
| a step seen as creating more buckets than it does | compiles | refused |
| a step seen as creating fewer buckets | | compiles; it is sound |
| a plain call, `normalizeTyped(ada, user)` | exact | exact |

Callers write their schemas as before. Nothing changes in `entity`,
`object`, `listOf` or `entityWithSelf` as they are called.

### What it costs

1. Generic code that writes names a third type parameter (see "some
   schema" above). Code that only reads does not.
2. A step that is given a type by hand has to state what it creates as
   well as what it needs, or it can only be read through.

Two tests of this part changed with it, each because what it pinned
was removed on purpose:

| Test | Before | Now |
| --- | --- | --- |
| "a step seen with more buckets than it has: the result type names too much" | showed the soft spot | replaced by three tests: the view cannot be written through; a step cannot be seen as creating more; a plain call is exact |
| "generic code walks any step, and keeps its types" | helper with two type parameters | the helper names the third; the assertions are the same |

One test file was removed with the form it tested: a file with one test,
"the shorter form does the same". See the next section.

### The edge in circles typed by hand, closed too

After the change above one edge was left, in the form that has since
been dropped. Two schemas in a circle, each with a written type and one
of them reached through `lazy`:

```ts
const user: Step<User, People & Drafts> = schema<User>().entity('users', {
  contactList: lazy(() => contactList)
});
const contactList: Step<ContactList, People & Drafts> =
  schema<ContactList>().entity('contactLists', { contacts: listOf(user) });

normalizeTyped(ada, user).entities.drafts;   // compiled; not there
```

`user` was accepted because `contactList` said it creates `drafts`, and
`contactList` because `user` said so. Neither does.

Closed by two changes:

1. `lazy` hands no mark on. What the step behind it creates is not known
   where it stands, so it states nothing.
2. `lazy` is no longer handed out. The form cannot be written any more,
   and its test file is removed.

`entityWithSelf` was never open to this: "self" carries no mark, and the
second schema is created inside the first, so there is no written type
that could be wrong.

### What is left

**The mark is taken at its word.** That it matches what `addBuckets`
does is stated by the builder (`entity`, `entityWithSelf`), not proven by
the compiler. The same held before for `hasBuckets`.

## Not tried

- the consumer app on top of it
- a relation added after a schema was created (`define` in a set-up
  function, as the consumer app does it)

## Where it stands

The form is sound and it runs, in both directions, with no cast and no
overload in it. Part 2 shows that the adapter can stand on it. It is
another design of what a schema is:

1. It changes the notation: `listOf(x)` for `[x]`, and
   `schema<Meta>().object({ … })` for a plain object with relations.
2. Schemas in a circle are written with `entityWithSelf`, one inside the
   other. `define` has no counterpart: a schema is complete when it is
   created.
3. An id that is not stored is an error on reading.
4. Two soft spots remain in "checked", listed above. A third one, a step
   seen with more buckets than it has, was found in these trials and
   closed.

Open in the repository, apart from the typed walk: whether `normalize` and
`denormalize` keep their overload or go back to one signature with a cast.
