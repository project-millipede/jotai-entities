import { denormalizeFrom } from './denormalize';
import { normalizeFrom } from './normalize';
import { PlanKind, planFromFields } from './schema-plan';
import type { EntityPlan, PlanField, PlanNode, SlotKind } from './schema-plan';
import type {
  Dictionary,
  Entities,
  EntityId,
  EntitySchemaNode,
  RelationLink
} from './types';
import { readEntityId } from './utils';
import { isRecord } from '../utils/guards';
import type { SetFieldTypes } from '../utils/type-utils';

// ---------------------------------------------------------------------
// A typed step: what a schema node states about the value at its place.
// `idForm` is the stored form (an id, a list of ids), `nestedForm` the
// nested form.
// `ReachedEntities` is the buckets it is read from and written to.
//
// A step does not walk. It states its types, in marks that exist in the
// types only, and its plan (`node`). The plan walk goes along that plan.
// ---------------------------------------------------------------------
export type Forms = { idForm: unknown; nestedForm: unknown };

/**
 * The id form of a value: the value with an id where an entity stood.
 *
 * 1. It is what `normalize` hands back as `result`, and what `denormalize`
 *    takes.
 * 2. An entity becomes its id, and a list of entities a list of ids. A
 *    plain object keeps its own fields; only the entities inside it are
 *    exchanged.
 * 3. It is read off the forms a builder schema states (`idForm`).
 *
 * Type parameters:
 * - `F`: the forms of a builder schema.
 *
 * @example
 * type User = { id: string; name: string };
 * type Meta = { note: string; editors: User[] };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 * const meta = schema<Meta>().object({ editors: listOf(user) });
 *
 * // The schema      IdForm of its forms
 * // post            string
 * // listOf(post)    string[]
 * // meta            { note: string; editors: string[] }
 */
export type IdForm<F extends Forms> = F['idForm'];

/**
 * The nested form of a value: the value as it comes in, with the entities
 * in place.
 *
 * 1. It is what `normalize` takes, and what `denormalize` hands back.
 * 2. For an entity it is the type the schema was declared with, for a
 *    list a list of that, for a plain object the object.
 * 3. It is read off the forms a builder schema states (`nestedForm`).
 *
 * Type parameters:
 * - `F`: the forms of a builder schema.
 *
 * @example
 * type User = { id: string; name: string };
 * type Meta = { note: string; editors: User[] };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 * const meta = schema<Meta>().object({ editors: listOf(user) });
 *
 * // The schema      NestedForm of its forms
 * // post            Post
 * // listOf(post)    Post[]
 * // meta            Meta
 */
export type NestedForm<F extends Forms> = F['nestedForm'];

/**
 * What every step can be asked without knowing its types. This is "some
 * schema".
 *
 * 1. A step states one thing at run time: its plan node. The plan walk
 *    goes along it, and the adapter looks its buckets up in it. Nothing
 *    else says what a step is.
 */
export interface SomeBuilderSchema {
  /**
   * What stands at this place, as a plan node: one entity, a list of
   * entities, a list that is gone through, or a plain object.
   *
   * 1. It is asked for when a schema is used, not when a step is created.
   *    An entity that leads back to itself is complete by then.
   * 2. It is a plan node as the plan walk reads it: where it leads to an
   *    entity, that entity can be asked for its own plan (`createTarget`).
   */
  node: () => PlanNode;
}

export interface BuilderSchema<
  F extends Forms,
  ReachedEntities,
  WrittenEntities = unknown,
  Paths = unknown,
  Links = unknown
> extends SomeBuilderSchema {
  /**
   * A mark that exists in the types only: the buckets data is written
   * into along this step, apart from anything it reaches through "self".
   * Nothing sets it and nothing reads it.
   *
   * 1. It stands where a step hands something out. So a step can be seen
   *    as leaving fewer buckets than it does, never as leaving more.
   * 2. `ReachedEntities` is the other way round: a step can be seen as needing
   *    more buckets than it does, never fewer.
   * 3. Data can be written along a step only where the two meet: every
   *    bucket it needs is one it writes into. See `normalizeTyped`.
   */
  readonly BUCKETS_TYPE_ANCHOR?: () => WrittenEntities;
  /**
   * A second mark of the same kind: for every bucket this step reaches,
   * the paths of its list relations. A step can be seen as having fewer
   * of them, never more.
   */
  readonly PATHS_TYPE_ANCHOR?: () => Paths;
  /**
   * A third mark of the same kind: for every bucket this step reaches,
   * all its relations, each with its path, its kind and the bucket it
   * leads to. A step can be seen as having fewer of them, never more.
   */
  readonly LINKS_TYPE_ANCHOR?: () => Links;
  /**
   * Two more marks of the same kind, one for each direction: what the
   * step takes and what it gives, and the buckets it needs for it.
   *
   * 1. They are what the types of a schema are read off: the stored form
   *    (`idForm`), the nested form (`nestedForm`), and the buckets
   *    (`ReachedEntities`).
   * 2. Nothing sets them and nothing calls them. The walking is the plan
   *    walk's, along the plan the step states (`node`).
   */
  readonly RESOLVE_TYPE_ANCHOR?: (
    value: IdForm<F>,
    source: ReachedEntities
  ) => NestedForm<F>;
  readonly STORE_TYPE_ANCHOR?: (
    value: NestedForm<F>,
    sink: ReachedEntities
  ) => IdForm<F>;
}

export type PairsShape<Pairs> = { [Key in keyof Pairs]: Forms };

export type Steps<Pairs extends PairsShape<Pairs>, ReachedEntities> = {
  [Key in keyof Pairs]: BuilderSchema<Pairs[Key], ReachedEntities>;
};

// What the steps of one object read from, all of them together.
//
// A call cannot work this out by itself: where two steps name buckets
// that have nothing to do with each other (`customer: user, product`),
// the compiler settles on one of them. Here the buckets of every step
// are put together.
export type NeedsOf<Given> = Given[keyof Given] extends {
  readonly RESOLVE_TYPE_ANCHOR?: (
    value: never,
    source: infer ReachedEntities
  ) => unknown;
}
  ? ReachedEntities
  : never;

// The mark of one step: the buckets it creates.
type MarkOf<Step> = Step extends {
  readonly BUCKETS_TYPE_ANCHOR?: () => infer WrittenEntities;
}
  ? WrittenEntities
  : unknown;

// The marks of the steps of one object, all of them together.
type MarksOf<Given> = AllOf<{
  [Field in keyof Given]: MarkOf<Given[Field]>;
}>;

// The list paths one step states.
type PathMarkOf<Step> = Step extends {
  readonly PATHS_TYPE_ANCHOR?: () => infer Paths;
}
  ? Paths
  : unknown;

// The list paths of the steps of one object, all of them together.
export type PathsOf<Given> = AllOf<{
  [Field in keyof Given]: PathMarkOf<Given[Field]>;
}>;

// The links one step states.
type LinkMarkOf<Step> = Step extends {
  readonly LINKS_TYPE_ANCHOR?: () => infer Links;
}
  ? Links
  : unknown;

// The links of the steps of one object, all of them together.
export type LinkMarksOf<Given> = AllOf<{
  [Field in keyof Given]: LinkMarkOf<Given[Field]>;
}>;

// What a step adds to the list paths of the object it is a field of
// (`asField`), and of the list it is an element of (`asElement`). Both
// exist in the types only, next to `idForm` and `nestedForm`.
type FieldPathsOf<F> = F extends { asField: infer Below extends string }
  ? Below
  : never;
type ElementPathsOf<F> = F extends { asElement: infer Below extends string }
  ? Below
  : never;
type Joined<Field extends string, Below extends string> = Below extends ''
  ? Field
  : `${Field}.${Below}`;

/** The list relation paths of an object with these relation fields. */
export type ListPathsOf<Pairs> = {
  [Field in keyof Pairs & string]: Joined<Field, FieldPathsOf<Pairs[Field]>>;
}[keyof Pairs & string];

/**
 * The relations a step adds to the place it stands at. It exists in the
 * types only, next to `idForm` and `nestedForm`.
 *
 * 1. A path is written from that place on, with what joins it in front:
 *    `''` for the place itself, `.owner` for a field of a plain object,
 *    `[]` for the elements of a list.
 * 2. So a path is put together by writing the parts one after the other.
 *
 * @example
 * // The path a step adds, each time to a relation that leads to `users`:
 * // user                             ''          entity
 * // listOf(user)                     ''          entityList
 * // object({ owner: user })          '.owner'    entity
 * // listOf(object({ owner: user }))  '[].owner'  entity
 */
type LinksAt<F> = F extends { links: infer Link extends RelationLink }
  ? Link
  : never;

/**
 * The relations of a list, from the relations of its element.
 *
 * 1. A list of entities is one relation, of the kind `entityList`.
 * 2. Any other list hands the relations of its element on, behind `[]`.
 *
 * @example
 * // The element adds    The list adds
 * // '' entity        -> '' entityList      listOf(user)
 * // '.owner' entity  -> '[].owner' entity  listOf(object({ owner: user }))
 * // '' entityList    -> '[]' entityList    listOf(listOf(user))
 */
type ListLinksOf<Link extends RelationLink> =
  Link extends RelationLink<
    infer Path extends string,
    infer Kind extends SlotKind,
    infer Target extends string
  >
    ? [Path, Kind] extends ['', typeof PlanKind.ENTITY]
      ? RelationLink<'', typeof PlanKind.ENTITY_LIST, Target>
      : RelationLink<`[]${Path}`, Kind, Target>
    : never;

// One relation, with something written in front of its path.
type LinkBehind<Link extends RelationLink, Front extends string> =
  Link extends RelationLink<
    infer Path extends string,
    infer Kind extends SlotKind,
    infer Target extends string
  >
    ? RelationLink<`${Front}${Path}`, Kind, Target>
    : never;

/**
 * The relations of an object with these relation fields.
 *
 * @param Lead - What stands in front of a field name: `''` for the fields
 *   of an entity, `.` for the fields of a plain object inside one.
 *
 * @example
 * // { author: user, meta: object({ owner: user }) }, Lead ''
 * // -> RelationLink<'author', 'entity', 'users'>
 * //  | RelationLink<'meta.owner', 'entity', 'users'>
 */
export type FieldLinksOf<Pairs, Lead extends string> = {
  [Field in keyof Pairs & string]: LinkBehind<
    LinksAt<Pairs[Field]>,
    `${Lead}${Field}`
  >;
}[keyof Pairs & string];

// The same for steps that are made inside a function, where the steps
// themselves cannot be looked at: the compiler blanks out what they read
// through "self". `Marks` names the mark of every field, and `AllOf` puts
// them together.
type MarkSite<Marks> = {
  [Field in keyof Marks]: {
    readonly BUCKETS_TYPE_ANCHOR?: () => Marks[Field];
  };
};
type PathSite<Marks> = {
  [Field in keyof Marks]: {
    readonly PATHS_TYPE_ANCHOR?: () => Marks[Field];
  };
};
type LinkSite<Marks> = {
  [Field in keyof Marks]: {
    readonly LINKS_TYPE_ANCHOR?: () => Marks[Field];
  };
};
type AllOf<Marks> = {
  [Field in keyof Marks]: (buckets: Marks[Field]) => void;
}[keyof Marks] extends (buckets: infer All) => void
  ? All
  : never;

/**
 * An entity as it is stored: every relation field holds the id form of
 * what stands there (`IdForm`).
 *
 * 1. A field without a relation keeps its declared type.
 * 2. A relation field is required or optional exactly as the declared
 *    type has it.
 * 3. A relation the declared type has no field for adds none.
 *
 * Type parameters:
 * - `Input`: the declared type of the entity.
 * - `Pairs`: its relation fields, field name to the forms of the schema
 *   that stands there.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   editors?: User[];
 * };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   editors: listOf(user)
 * });
 *
 * // A post, as the bucket `posts` holds it:
 * // { id: string; title: string; author: string; editors?: string[] }
 */
export type StoredOf<Input, Pairs extends PairsShape<Pairs>> = SetFieldTypes<
  Input,
  { [Key in keyof Pairs]: IdForm<Pairs[Key]> }
>;

/**
 * An entity as it is handed out: every relation field holds the nested
 * form of what stands there (`NestedForm`).
 *
 * 1. A field without a relation keeps its declared type.
 * 2. A relation field is required or optional exactly as the declared
 *    type has it.
 * 3. A relation the declared type has no field for adds none.
 *
 * Type parameters:
 * - `Input`: the declared type of the entity.
 * - `Pairs`: its relation fields, field name to the forms of the schema
 *   that stands there.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = {
 *   id: string;
 *   title: string;
 *   author: User;
 *   editors?: User[];
 * };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   editors: listOf(user)
 * });
 *
 * // A post, as `denormalize` hands it out:
 * // { id: string; title: string; author: User; editors?: User[] }
 */
export type NestedOf<Input, Pairs extends PairsShape<Pairs>> = SetFieldTypes<
  Input,
  { [Key in keyof Pairs]: NestedForm<Pairs[Key]> }
>;

// Check: does the object have this field?
const isKeyOf = <T extends object>(value: T, key: PropertyKey): key is keyof T =>
  Object.hasOwn(value, key);

// The relation fields of one group, each with its plan node.
const fieldsOf = <Pairs extends PairsShape<Pairs>, ReachedEntities>(
  steps: Steps<Pairs, ReachedEntities>
): PlanField[] => {
  const fields: PlanField[] = [];
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      fields.push({ field, node: steps[field].node() });
    }
  }
  return fields;
};

/**
 * What a plan node of an entity leads to: the entity as the plan walk asks
 * for it.
 *
 * 1. The plan walk asks the thing a node leads to for its bucket, its id
 *    reader, what it gives for a missing entity, and its plan. An entity
 *    made by a call gives all four.
 * 2. The plan is made when it is first asked for, not when the entity is
 *    created. By then an entity that leads back to itself exists, so a
 *    circle needs no second move.
 * 3. The plan is made from the relations the calls stated
 *    (`planFromFields`). Nothing is worked out from the shape of a
 *    definition, so there is nothing to compile.
 * 4. Nothing can change such an entity after it is created. Its lock does
 *    nothing, and its definition in the other notation is empty.
 * 5. An id is read as a compiled schema reads it (`readEntityId`): an
 *    entity has an id, and one without is an error.
 * 6. It is stricter than a compiled schema in one answer, because the
 *    types of a schema written with calls say more: a relation leads to an
 *    entity. An id that is not stored is an error on reading, where a
 *    compiled schema gives `undefined`.
 *
 * @param key - The bucket of the entity.
 * @param fields - The relations of the entity as a tree, read when the
 *   plan is first asked for.
 * @returns The entity, as a plan node can lead to it.
 *
 * @example
 * const target = createTarget('posts', () => fieldsOf(steps));
 *
 * target.key;                 // 'posts'
 * target.getId({ id: 'p1' }); // 'p1'
 * target.getId({});           // TypeError: the id must be a string
 * target.fallback('p9');      // TypeError: no entity is stored under "p9"
 * target.plan.listPaths;      // ['comments']
 */
const createTarget = (
  key: string,
  fields: () => readonly PlanField[]
): EntitySchemaNode => {
  let plan: EntityPlan | undefined;

  const target: EntitySchemaNode = {
    key,
    definition: {},
    getId: input => readEntityId(key, input),
    fallback: id => {
      throw new TypeError(`Bucket "${key}": no entity is stored under "${id}".`);
    },
    lockDefinition: () => {},
    get plan() {
      plan ??= planFromFields(target, target.definition, fields());

      return plan;
    }
  };

  return target;
};

/**
 * The step of an entity, as far as it exists at run time: a plan node
 * that leads to the entity.
 *
 * 1. Everything else a step of an entity says is in its types. So every
 *    way to create an entity ends here, whatever its types are.
 *
 * @param key - The bucket of the entity.
 * @param fields - The relations of the entity as a tree, read when the
 *   plan is first asked for.
 * @returns The step: where this entity stands, there is a relation to it.
 *
 * @example
 * type User = { id: string; name: string };
 * // The entity is a post: { id: string; author: User }
 *
 * const user = schema<User>().entity('users', {});
 * // The relations of a post, as `entity` is handed them:
 * const steps = { author: user };
 *
 * const step = entityStep('posts', () => fieldsOf(steps));
 *
 * step.node();
 * // { kind: 'entity', target: the entity of `posts` }
 * // and that entity has: key 'posts', and the plan
 * // { fields: [
 * //     { field: 'author',
 * //       node: { kind: 'entity', target: the entity of `users` } }
 * //   ],
 * //   listPaths: [] }
 */
const entityStep = (
  key: string,
  fields: () => readonly PlanField[]
): SomeBuilderSchema => {
  const target = createTarget(key, fields);

  return { node: () => ({ kind: PlanKind.ENTITY, target }) };
};

// ---------------------------------------------------------------------
// A list of something.
// ---------------------------------------------------------------------
export const listOf = <
  F extends Forms,
  ReachedEntities,
  WrittenEntities,
  Paths,
  Links
>(
  element: BuilderSchema<F, ReachedEntities, WrittenEntities, Paths, Links>
): BuilderSchema<
  {
    idForm: IdForm<F>[];
    nestedForm: NestedForm<F>[];
    asField: ElementPathsOf<F>;
    links: ListLinksOf<LinksAt<F>>;
  },
  ReachedEntities,
  WrittenEntities,
  Paths,
  Links
> => ({
  // A list of entities is one relation. Any other list is gone through
  // element by element.
  node: () => {
    const below = element.node();

    return below.kind === PlanKind.ENTITY
      ? { kind: PlanKind.ENTITY_LIST, target: below.target }
      : { kind: PlanKind.PLAIN_LIST, element: below };
  }
});

// ---------------------------------------------------------------------
// A step that is looked up late: the entity as its own steps see it,
// inside `entityWithSelf`.
//
// 1. It hands no mark on. What the step behind it creates is not known
//    where it stands, so it states nothing.
// 2. It is not handed out to callers. With it, two schemas that are each
//    given a type by hand could vouch for each other's buckets.
// ---------------------------------------------------------------------
const lazy = <F extends Forms, ReachedEntities>(
  get: () => BuilderSchema<F, ReachedEntities>
): BuilderSchema<F, ReachedEntities> => ({
  node: () => get().node()
});

// ---------------------------------------------------------------------
// An entity.
// ---------------------------------------------------------------------

/**
 * The two forms of an entity, and what it adds where it stands.
 *
 * 1. Stored it is its id, handed out it is `Out`.
 * 2. A list of it is a list relation, at the path of the list (`asElement`).
 * 3. Where it stands there is one relation, to its bucket (`links`).
 */
type EntityPair<Out, Key extends string> = {
  idForm: EntityId;
  nestedForm: Out;
  asElement: '';
  links: RelationLink<'', typeof PlanKind.ENTITY, Key>;
};

const createEntity = <
  Input extends object,
  Pairs extends PairsShape<Pairs>,
  Key extends string,
  ChildNeeds,
  WrittenEntities,
  Paths,
  Links
>(
  key: Key,
  steps: Steps<Pairs, ChildNeeds>
): BuilderSchema<
  EntityPair<NestedOf<Input, Pairs>, Key>,
  Record<Key, Dictionary<StoredOf<Input, Pairs>>> & ChildNeeds,
  WrittenEntities,
  Paths,
  Links
> => entityStep(key, () => fieldsOf(steps));

// ---------------------------------------------------------------------
// A plain object with relations inside: `meta: { editors: [user] }`.
// ---------------------------------------------------------------------
const createObject = <
  Input extends object,
  Pairs extends PairsShape<Pairs>,
  ReachedEntities,
  WrittenEntities,
  Paths,
  Links
>(
  steps: Steps<Pairs, ReachedEntities>
): BuilderSchema<
  {
    idForm: StoredOf<Input, Pairs>;
    nestedForm: NestedOf<Input, Pairs>;
    asField: ListPathsOf<Pairs>;
    links: FieldLinksOf<Pairs, '.'>;
  },
  ReachedEntities,
  WrittenEntities,
  Paths,
  Links
> => ({
  node: () => ({ kind: PlanKind.PLAIN_OBJECT, fields: fieldsOf(steps) })
});

/**
 * Copies a relations object. A schema keeps the copy, never the object it
 * was given.
 *
 * 1. Why: a schema reads its relations when it is first used, to make
 *    its plan. If it kept the caller's object, a field taken away or
 *    replaced in that object before then would change what the schema
 *    does, without a word: the data would be stored in another shape
 *    than the schema was written for.
 * 2. With the copy a schema is complete when it is created. Nothing that
 *    is done to the caller's object afterwards reaches it.
 * 3. The compiler already refuses a relation that is added to the object.
 *    The copy covers what it lets through: a function that sees a
 *    required field as optional may delete it, as in the example.
 * 4. One level is enough. A nested part is a schema of its own (`object`)
 *    and is copied when it is created; a list (`listOf`) holds the schema
 *    it was given, not an object that could be edited.
 * 5. The schemas inside are not copied; the copy points at the same ones.
 *    A schema has to stay one object wherever it is used: it is what
 *    recognises an entity it has already built or stored in a walk.
 *
 * @param relations - The relations as the caller wrote them: field name to
 *   the schema of what that field holds.
 * @returns A new object with the same fields.
 *
 * @example
 * const relations = { author: user, comments: listOf(comment) };
 * const post = schema<Post>().entity('posts', relations);
 *
 * // Accepted by the compiler, although `comments` is required above:
 * const forget = (given: { comments?: unknown }) => {
 *   delete given.comments;
 * };
 * forget(relations);
 * // `post` still stores `comments` as ids: it reads its own copy.
 */
const copyRelations = <Relations extends object>(
  relations: Relations
): Relations => ({ ...relations });

/**
 * Carries the declared type of an entity; what `schema<Post>()` returns.
 *
 * 1. Each of `entity`, `object` and `entityWithSelf` keeps a copy of the
 *    relations it is given (`copyRelations`). A schema is complete when
 *    it is created.
 */
export class SchemaBuilder<Input extends object> {
  declare readonly INPUT_TYPE_ANCHOR?: Input;

  /**
   * An entity: stored in its bucket, its relation fields replaced by ids.
   *
   * 1. The relations are copied, see `copyRelations`.
   *
   * @param key - The bucket name.
   * @param steps - The relations: field name to the schema of what that
   *   field holds. The empty object for an entity without relations.
   * @returns The typed step of the entity.
   *
   * @example
   * const user = schema<User>().entity('users', {});
   * const post = schema<Post>().entity('posts', { author: user });
   */
  entity<Pairs extends PairsShape<Pairs>, Key extends string, Given>(
    key: Key,
    steps: Given & Steps<Pairs, NeedsOf<Given>>
  ) {
    return createEntity<
      Input,
      Pairs,
      Key,
      NeedsOf<Given>,
      OwnBucket<Input, Pairs, Key> & MarksOf<Given>,
      Record<Key, ListPathsOf<Pairs>> & PathsOf<Given>,
      Record<Key, FieldLinksOf<Pairs, ''>> & LinkMarksOf<Given>
    >(key, copyRelations(steps));
  }

  /**
   * A plain object that has relations inside. It is stored where it
   * stands, in its entity; only its relations are replaced by ids.
   *
   * 1. The relations are copied, see `copyRelations`.
   *
   * @param steps - The relations inside the plain object.
   * @returns The typed step of the plain object.
   *
   * @example
   * const post = schema<Post>().entity('posts', {
   *   meta: schema<Meta>().object({ editors: listOf(user) })
   * });
   */
  object<Pairs extends PairsShape<Pairs>, Given>(
    steps: Given & Steps<Pairs, NeedsOf<Given>>
  ) {
    return createObject<
      Input,
      Pairs,
      NeedsOf<Given>,
      MarksOf<Given>,
      PathsOf<Given>,
      LinkMarksOf<Given>
    >(copyRelations(steps));
  }

  /** Hands back what it is given. See `entityWithSelf`. */
  same<Value>(value: Value): Value {
    return value;
  }

  /**
   * An entity with relations that lead back to itself.
   *
   * 1. The relations come in two groups: the ones to other schemas, and
   *    the ones that lead back, given by a function that receives the
   *    entity itself.
   * 2. The entity hands out a type worked out from its relations. Its own
   *    steps are written before that type exists, so they are told it
   *    hands out the declared type.
   * 3. That the two agree cannot be seen in here. It can be seen at a
   *    call, where the types are known. The method asks for it there,
   *    through the type of `this`: the builder has to hold a function
   *    from the one step type to the other, and what it holds is `same`.
   * 4. Both groups are copied, see `copyRelations`: the object that is
   *    given, and the object the function hands back.
   *
   * @param key - The bucket name.
   * @param steps - The first group: the relations to other schemas.
   * @param createSelfSteps - The second group: a function that is handed
   *   the entity itself and hands back the relations that lead back to
   *   it. It is called once, while the entity is being created. Inside
   *   it the entity can be put into a relation; it cannot be used yet.
   * @returns The typed step of the entity, with both groups.
   *
   * @example
   * const comment = schema<Comment>().entityWithSelf(
   *   'comments',
   *   { commenter: user },
   *   self => ({ comments: listOf(self) })
   * );
   */
  entityWithSelf<
    Pairs extends PairsShape<Pairs>,
    SelfPairs extends PairsShape<SelfPairs>,
    Key extends string,
    Given,
    Marks,
    PathMarks,
    LinkMarks
  >(
    this: SchemaBuilder<Input> & {
      same: (
        step: WorkedStep<
          Input,
          Pairs & SelfPairs,
          NeedsOfSelf<
            Input,
            Pairs & SelfPairs,
            Key,
            NeedsOf<Given> & AllOf<Marks>
          >,
          Key
        >
      ) => DeclaredStep<
        Input,
        NeedsOfSelf<
          Input,
          Pairs & SelfPairs,
          Key,
          NeedsOf<Given> & AllOf<Marks>
        >,
        Key
      >;
    },
    key: Key,
    steps: Given & Steps<Pairs, NeedsOf<Given>>,
    createSelfSteps: <Self>(
      self: DeclaredStep<Input, Self, Key>
    ) => Steps<SelfPairs, Self & AllOf<Marks>> &
      MarkSite<Marks> &
      PathSite<PathMarks> &
      LinkSite<LinkMarks>
  ): BuilderSchema<
    EntityPair<NestedOf<Input, Pairs & SelfPairs>, Key>,
    NeedsOfSelf<Input, Pairs & SelfPairs, Key, NeedsOf<Given> & AllOf<Marks>>,
    OwnBucket<Input, Pairs & SelfPairs, Key> & MarksOf<Given> & AllOf<Marks>,
    Record<Key, ListPathsOf<Pairs & SelfPairs>> &
      PathsOf<Given> &
      AllOf<PathMarks>,
    Record<Key, FieldLinksOf<Pairs & SelfPairs, ''>> &
      LinkMarksOf<Given> &
      AllOf<LinkMarks>
  > {
    type ReachedEntities = NeedsOfSelf<
      Input,
      Pairs & SelfPairs,
      Key,
      NeedsOf<Given> & AllOf<Marks>
    >;

    // The evidence, taken from the call.
    const asDeclared: (
      step: WorkedStep<Input, Pairs & SelfPairs, ReachedEntities, Key>
    ) => DeclaredStep<Input, ReachedEntities, Key> = this.same;

    // The entity as its own steps see it. It is looked up late: the
    // entity does not exist yet when its steps are made.
    const slot: { step?: DeclaredStep<Input, ReachedEntities, Key> } = {};
    const self = lazy((): DeclaredStep<Input, ReachedEntities, Key> => {
      if (slot.step === undefined) {
        throw new TypeError(`Bucket "${key}": used before it was complete.`);
      }
      return slot.step;
    });

    const final = createEntityOfTwo<
      Input,
      Pairs,
      SelfPairs,
      Key,
      ReachedEntities,
      OwnBucket<Input, Pairs & SelfPairs, Key> & MarksOf<Given> & AllOf<Marks>,
      Record<Key, ListPathsOf<Pairs & SelfPairs>> &
        PathsOf<Given> &
        AllOf<PathMarks>,
      Record<Key, FieldLinksOf<Pairs & SelfPairs, ''>> &
        LinkMarksOf<Given> &
        AllOf<LinkMarks>
    >(
      key,
      copyRelations(steps),
      copyRelations(createSelfSteps(self))
    );
    slot.step = asDeclared(final);

    return final;
  }
}

/**
 * Opens a schema for one declared type.
 *
 * 1. It has the name of the library's own `schema`, because it stands for
 *    it. The tests of the typed walk import the library's one as
 *    `realSchema`.
 *
 * @returns The builder whose `entity` and `entityWithSelf` name the bucket
 * and the relations.
 *
 * @example
 * const user = schema<User>().entity('users', {});
 */
export const schema = <Input extends object>(): SchemaBuilder<Input> =>
  new SchemaBuilder<Input>();

// ---------------------------------------------------------------------
// The two public functions: no cast, no overload.
//
// The walking is the plan walk's. A schema written with calls states its
// plan (`node`), and the plan walk goes along it. What comes back is given
// the type the calls worked out by a guard, which reports what the walk
// found as it looked at every place it filled.
// ---------------------------------------------------------------------

/**
 * Whether a value is buckets of entities, as the plan walk reads them.
 *
 * @param value - What was handed in as the buckets.
 * @returns Whether it is an object of objects.
 */
const isEntities = (value: unknown): value is Entities =>
  isRecord(value) && Object.values(value).every(isRecord);

/**
 * Whether what the plan walk handed back is the nested form the calls
 * worked out.
 *
 * 1. The compiler takes this guard at its word. The word is the walk's:
 *    it looked at every value in the moment it put it into its place.
 *
 * @param output - What the walk handed back.
 * @param sound - Whether every place the walk filled held what the plan
 *   says.
 * @returns Whether the output is what the plan says.
 */
const isNestedAs = <F extends Forms>(
  output: unknown,
  sound: boolean
): output is NestedForm<F> => sound;

/**
 * Reads a result back into its nested form, along a schema written with
 * calls.
 *
 * 1. The walking is the plan walk's (`denormalizeFrom`), along the plan
 *    the schema states.
 * 2. An id that is not stored is an error. See `createTarget`.
 *
 * @param input - The stored form: an id, a list of ids, or a plain object
 *   that holds them.
 * @param root - The schema that describes it.
 * @param entities - The buckets to read from.
 * @returns The nested form, typed from the calls.
 * @throws {TypeError} When an id is not stored, or when the walk handed
 *   back data its plan does not describe.
 *
 * @example
 * const back: Post[] = denormalizeTyped(['p1'], listOf(post), entities);
 */
export const denormalizeTyped = <F extends Forms, ReachedEntities>(
  input: IdForm<F>,
  root: BuilderSchema<F, ReachedEntities>,
  entities: ReachedEntities
): NestedForm<F> => {
  if (!isEntities(entities)) {
    throw new TypeError('denormalize: the entities are not buckets of entities.');
  }

  const walked = denormalizeFrom(input, root.node(), entities);
  const output: unknown = walked.output;

  if (!isNestedAs<F>(output, walked.sound)) {
    throw new TypeError(
      'denormalize: the walk handed back data that its plan does not describe.'
    );
  }

  return output;
};

/**
 * Whether what the plan walk handed back is the stored form the calls
 * worked out. See `isNestedAs`.
 *
 * @param output - What the walk handed back.
 * @param sound - Whether every place the walk filled held what the plan
 *   says.
 * @returns Whether the output is what the plan says.
 */
const isStoredAs = <F extends Forms, WrittenEntities>(
  output: unknown,
  sound: boolean
): output is { result: IdForm<F>; entities: WrittenEntities } => sound;

/**
 * Takes nested data apart, along a schema written with calls.
 *
 * 1. The walking is the plan walk's (`normalizeFrom`), along the plan the
 *    schema states.
 * 2. A bucket is there when an entity went into it. A bucket the schema
 *    names and no entity went into is left out, as with a compiled
 *    schema.
 * 3. An entity without an id is an error. See `createTarget`.
 *
 * @param input - The nested data.
 * @param root - The schema that describes it.
 * @returns The result and the buckets, typed from the calls.
 * @throws {TypeError} When an entity has no id, or when the walk handed
 *   back data its plan does not describe.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * // The nested data:
 * const posts: Post[] = [
 *   { id: 'p1', title: 'Hello', author: { id: 'u1', name: 'Ada' } }
 * ];
 *
 * const { result, entities } = normalizeTyped(posts, listOf(post));
 * // result   => ['p1']
 * // entities => {
 * //   posts: { p1: { id: 'p1', title: 'Hello', author: 'u1' } },
 * //   users: { u1: { id: 'u1', name: 'Ada' } } }
 */
export const normalizeTyped = <
  F extends Forms,
  ReachedEntities extends object,
  WrittenEntities extends ReachedEntities
>(
  input: NestedForm<F>,
  root: BuilderSchema<F, ReachedEntities, WrittenEntities>
): { result: IdForm<F>; entities: WrittenEntities } => {
  const walked = normalizeFrom(input, root.node());
  const output: unknown = walked.output;

  if (!isStoredAs<F, WrittenEntities>(output, walked.sound)) {
    throw new TypeError(
      'normalize: the walk handed back data that its plan does not describe.'
    );
  }

  return output;
};

// =====================================================================
// A schema that points at itself, written without a type and without
// an unchecked statement.
// =====================================================================

type OwnBucket<Input, All extends PairsShape<All>, Key extends string> = Record<
  Key,
  Dictionary<StoredOf<Input, All>>
>;

/**
 * An entity whose relations come in two groups: the ones it was created
 * with, and the ones that lead back to itself.
 */
const createEntityOfTwo = <
  Input extends object,
  First extends PairsShape<First>,
  Second extends PairsShape<Second>,
  Key extends string,
  ReachedEntities extends OwnBucket<Input, First & Second, Key>,
  WrittenEntities,
  Paths,
  Links
>(
  key: Key,
  first: Steps<First, ReachedEntities>,
  second: Steps<Second, ReachedEntities>
): BuilderSchema<
  EntityPair<NestedOf<Input, First & Second>, Key>,
  ReachedEntities,
  WrittenEntities,
  Paths,
  Links
> => entityStep(key, () => [...fieldsOf(first), ...fieldsOf(second)]);

type DeclaredStep<Input, ReachedEntities, Key extends string> = BuilderSchema<
  EntityPair<Input, Key>,
  ReachedEntities,
  unknown,
  unknown,
  unknown
>;
type WorkedStep<
  Input,
  All extends PairsShape<All>,
  ReachedEntities,
  Key extends string
> = BuilderSchema<
  EntityPair<NestedOf<Input, All>, Key>,
  ReachedEntities,
  unknown,
  unknown,
  unknown
>;
type NeedsOfSelf<
  Input,
  All extends PairsShape<All>,
  Key extends string,
  ChildNeeds
> = OwnBucket<Input, All, Key> & ChildNeeds;
