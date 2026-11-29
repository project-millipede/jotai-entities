import { denormalizeFrom } from './denormalize';
import { normalizeFrom } from './normalize';
import { planFromFields } from './schema-plan';
import type {
  BucketPlan,
  EntityPlan,
  PlanField,
  PlanNode
} from './schema-plan';
import type {
  Dictionary,
  Entities,
  EntityId,
  EntitySchemaNode,
  RelationLink
} from './types';
import { assertEntityId, readEntityId } from './utils';
import { isRecord } from '../utils/guards';

// ---------------------------------------------------------------------
// A typed step: what a schema node does with the value at its place.
// `in` is the stored form (an id, a list of ids), `out` the nested form.
// `Needs` is the buckets the step reads from and writes to.
// ---------------------------------------------------------------------
export type Pair = { in: unknown; out: unknown };

/** Where a step stands: as a field of an object, or as an element of a list. */
export type Place = 'field' | 'element';

/**
 * What every step can be asked without knowing its types: the buckets it
 * reaches, with the relations of each. This is "some schema".
 */
export interface SomeStep {
  /** Notes every bucket this step reaches, with the plan of its relations. */
  describe: (into: Map<string, BucketPlan>, done: Set<object>) => void;
  /** The list relations found at this place, as paths from it. */
  listPaths: (place: Place) => readonly string[];
  /**
   * What stands at this place, as a plan node: one entity, a list of
   * entities, a list that is gone through, or a plain object.
   *
   * 1. It is asked for when a schema is described, not when a step is
   *    created. An entity that leads back to itself is complete by then.
   * 2. It is a plan node as the plan walk reads it: where it leads to an
   *    entity, that entity can be asked for its own plan (`createTarget`).
   */
  node: () => PlanNode;
}

export interface Typed<
  P extends Pair,
  Needs,
  Buckets = unknown,
  Paths = unknown,
  Links = unknown
> extends SomeStep {
  /**
   * A mark that exists in the types only: the buckets this step creates
   * when it is written through, apart from anything it reaches through
   * "self". Nothing sets it and nothing reads it.
   *
   * 1. It stands where a step hands something out. So a step can be seen
   *    as creating fewer buckets than it does, never as creating more.
   * 2. `Needs` is the other way round: a step can be seen as needing
   *    more buckets than it does, never fewer.
   * 3. A step can be written through only where the two meet: it creates
   *    everything it needs. See `normalizeTyped`.
   */
  readonly BUCKETS_TYPE_ANCHOR?: () => Buckets;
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
  /** Reading: the stored form becomes the nested form. */
  resolve: (value: P['in'], source: Needs, walk: object) => P['out'];
  /** Writing: the nested form becomes the stored form; entities go into `sink`. */
  store: (value: P['out'], sink: Needs, walk: object) => P['in'];
  /** Creates the buckets this step writes to, and notes their names. */
  addBuckets: (
    target: Partial<Needs>,
    names: Set<string>,
    done: Set<object>
  ) => void;
}

export type PairsShape<Pairs> = { [Key in keyof Pairs]: Pair };

export type Steps<Pairs extends PairsShape<Pairs>, Needs> = {
  [Key in keyof Pairs]: Typed<Pairs[Key], Needs>;
};

// What the steps of one object read from, all of them together.
//
// A call cannot work this out by itself: where two steps name buckets
// that have nothing to do with each other (`customer: user, product`),
// the compiler settles on one of them. Here the buckets of every step
// are put together.
export type NeedsOf<Given> = Given[keyof Given] extends {
  resolve: (value: never, source: infer Needs, walk: object) => unknown;
}
  ? Needs
  : never;

// The mark of one step: the buckets it creates.
type MarkOf<Step> = Step extends {
  readonly BUCKETS_TYPE_ANCHOR?: () => infer Buckets;
}
  ? Buckets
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
// exist in the types only, next to `in` and `out`.
type FieldPathsOf<P> = P extends { asField: infer Below extends string }
  ? Below
  : never;
type ElementPathsOf<P> = P extends { asElement: infer Below extends string }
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
 * types only, next to `in` and `out`.
 *
 * 1. A path is written from that place on, with what joins it in front:
 *    `''` for the place itself, `.owner` for a field of a plain object,
 *    `[]` for the elements of a list.
 * 2. So a path is put together by writing the parts one after the other.
 *
 * @example
 * // The path a step adds, each time to a relation that leads to `users`:
 * // user                             ''          single
 * // listOf(user)                     ''          list
 * // object({ owner: user })          '.owner'    single
 * // listOf(object({ owner: user }))  '[].owner'  single
 */
type LinksAt<P> = P extends { links: infer Link extends RelationLink }
  ? Link
  : never;

/**
 * The relations of a list, from the relations of its element.
 *
 * 1. A list of entities is one relation, of the kind `list`.
 * 2. Any other list hands the relations of its element on, behind `[]`.
 *
 * @example
 * // The element adds     The list adds
 * // ''        single  -> ''          list    listOf(user)
 * // '.owner'  single  -> '[].owner'  single  listOf(object({ owner: user }))
 * // ''        list    -> '[]'        list    listOf(listOf(user))
 */
type ListLinksOf<Link extends RelationLink> =
  Link extends RelationLink<
    infer Path extends string,
    infer Kind extends 'single' | 'list',
    infer Target extends string
  >
    ? [Path, Kind] extends ['', 'single']
      ? RelationLink<'', 'list', Target>
      : RelationLink<`[]${Path}`, Kind, Target>
    : never;

// One relation, with something written in front of its path.
type LinkBehind<Link extends RelationLink, Front extends string> =
  Link extends RelationLink<
    infer Path extends string,
    infer Kind extends 'single' | 'list',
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
 * // -> RelationLink<'author', 'single', 'users'>
 * //  | RelationLink<'meta.owner', 'single', 'users'>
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

// The relation fields in one form, each of them possibly not there.
type InPart<Pairs extends PairsShape<Pairs>> = {
  [Key in keyof Pairs]?: Pairs[Key]['in'];
};
type OutPart<Pairs extends PairsShape<Pairs>> = {
  [Key in keyof Pairs]?: Pairs[Key]['out'];
};

// The relation fields, required or optional exactly as the declared
// type has them, in the stored form or in the nested form.
type RelationPart<
  Input,
  Pairs extends PairsShape<Pairs>,
  Side extends keyof Pair
> = {
  [Key in keyof Pick<Input, keyof Pairs & keyof Input>]: Pairs[Key &
    keyof Pairs][Side];
};

/** An entity as it is stored: relation fields hold the stored form. */
export type StoredOf<Input, Pairs extends PairsShape<Pairs>> = Omit<
  Input,
  keyof Pairs
> &
  RelationPart<Input, Pairs, 'in'>;

/** An entity as it is handed out: relation fields hold the nested form. */
export type NestedOf<Input, Pairs extends PairsShape<Pairs>> = Omit<
  Input,
  keyof Pairs
> &
  RelationPart<Input, Pairs, 'out'>;

// Check: does the object have this field?
const isKeyOf = <T extends object>(value: T, key: PropertyKey): key is keyof T =>
  Object.hasOwn(value, key);

// Reading: the relation fields of one group, read into `target`.
const resolveInto = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>,
  ids: InPart<Pairs>,
  target: OutPart<Pairs>,
  source: Needs,
  walk: object
): void => {
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      const value = ids[field];
      if (value !== undefined) {
        target[field] = steps[field].resolve(value, source, walk);
      }
    }
  }
};

// Writing: the relation fields of one group, stored, their ids put into
// `target`.
const storeInto = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>,
  nested: OutPart<Pairs>,
  target: InPart<Pairs>,
  sink: Needs,
  walk: object
): void => {
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      const related = nested[field];
      if (related !== undefined) {
        target[field] = steps[field].store(related, sink, walk);
      }
    }
  }
};

// The list relation paths of one group of relation fields.
const listPathsOf = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>
): string[] => {
  const paths: string[] = [];
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      for (const below of steps[field].listPaths('field')) {
        paths.push(below === '' ? field : `${field}.${below}`);
      }
    }
  }
  return paths;
};

// The relation fields of one group, each with its plan node.
const fieldsOf = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>
): PlanField[] => {
  const fields: PlanField[] = [];
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      fields.push({ field, node: steps[field].node() });
    }
  }
  return fields;
};

// Describes the schemas one group of relation fields leads to.
const describeOf = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>,
  into: Map<string, BucketPlan>,
  done: Set<object>
): void => {
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      steps[field].describe(into, done);
    }
  }
};

// The buckets of one group of relation fields.
const addBucketsOf = <Pairs extends PairsShape<Pairs>, Needs>(
  steps: Steps<Pairs, Needs>,
  target: Partial<Needs>,
  names: Set<string>,
  done: Set<object>
): void => {
  for (const field of Object.keys(steps)) {
    if (isKeyOf(steps, field)) {
      steps[field].addBuckets(target, names, done);
    }
  }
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
 * 5. It is stricter than a compiled schema in two answers, because the
 *    types of a schema written with calls say more:
 *    a. An entity has an id. One without is an error, where a compiled
 *       schema leaves it out.
 *    b. A relation leads to an entity. An id that is not stored is an
 *       error on reading, where a compiled schema gives `undefined`.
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
    getId: input => {
      const id = readEntityId(key, input);
      // A schema written with calls says the id is there.
      assertEntityId(key, id);

      return id;
    },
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

// ---------------------------------------------------------------------
// A list of something.
// ---------------------------------------------------------------------
export const listOf = <P extends Pair, Needs, Buckets, Paths, Links>(
  element: Typed<P, Needs, Buckets, Paths, Links>
): Typed<
  {
    in: P['in'][];
    out: P['out'][];
    asField: ElementPathsOf<P>;
    links: ListLinksOf<LinksAt<P>>;
  },
  Needs,
  Buckets,
  Paths,
  Links
> => ({
  resolve: (values, source, walk) =>
    values.map(value => element.resolve(value, source, walk)),
  store: (values, sink, walk) =>
    values.map(value => element.store(value, sink, walk)),
  addBuckets: (target, names, done) => element.addBuckets(target, names, done),
  describe: (into, done) => element.describe(into, done),
  // A list that is a field has the paths of its elements. A list inside
  // a list has no single path.
  listPaths: place => (place === 'field' ? element.listPaths('element') : []),
  // A list of entities is one relation. Any other list is gone through
  // element by element.
  node: () => {
    const below = element.node();

    return below.kind === 'single'
      ? { kind: 'list', target: below.target }
      : { kind: 'each', element: below };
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
const lazy = <P extends Pair, Needs>(
  get: () => Typed<P, Needs>
): Typed<P, Needs> => ({
  resolve: (value, source, walk) => get().resolve(value, source, walk),
  store: (value, sink, walk) => get().store(value, sink, walk),
  addBuckets: (target, names, done) => get().addBuckets(target, names, done),
  describe: (into, done) => get().describe(into, done),
  listPaths: place => get().listPaths(place),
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
  in: EntityId;
  out: Out;
  asElement: '';
  links: RelationLink<'', 'single', Key>;
};

const createEntity = <
  Input extends object,
  Pairs extends PairsShape<Pairs>,
  Key extends string,
  ChildNeeds,
  Buckets,
  Paths,
  Links
>(
  key: Key,
  steps: Steps<Pairs, ChildNeeds>
): Typed<
  EntityPair<NestedOf<Input, Pairs>, Key>,
  Record<Key, Dictionary<StoredOf<Input, Pairs>>> & ChildNeeds,
  Buckets,
  Paths,
  Links
> => {
  type Stored = StoredOf<Input, Pairs>;
  type Nested = NestedOf<Input, Pairs>;
  type Needs = Record<Key, Dictionary<Stored>> & ChildNeeds;

  // Reading: what this schema has built in each walk, by id.
  const built = new WeakMap<object, Map<EntityId, Nested>>();
  // Writing: the input objects this schema has stored in each walk.
  const stored = new WeakMap<object, Map<object, EntityId>>();
  // What a plan node of this entity leads to.
  const target = createTarget(key, () => fieldsOf(steps));

  const self: Typed<EntityPair<Nested, Key>, Needs, Buckets, Paths, Links> = {
    resolve: (id, source, walk) => {
      const seen = built.get(walk) ?? new Map<EntityId, Nested>();
      built.set(walk, seen);

      const known = seen.get(id);
      if (known !== undefined) {
        return known;
      }

      const buckets: Record<Key, Dictionary<Stored>> = source;
      const entity = buckets[key][id];
      if (entity === undefined) {
        throw new TypeError(`Bucket "${key}": no entity is stored under "${id}".`);
      }

      const plain: Omit<Input, keyof Pairs> = entity;
      const relations: OutPart<Pairs> = {};
      // One object under two types. It is noted under its id before its
      // relations are read, so an entity that is reached again through
      // itself is found and not built a second time.
      const result: Nested = Object.assign(relations, plain);
      seen.set(id, result);

      resolveInto(steps, entity, relations, source, walk);

      return result;
    },

    store: (value, sink, walk) => {
      // The id is read as from data nobody has checked, and then checked.
      const unchecked: unknown = value;
      const id = isRecord(unchecked) ? unchecked['id'] : undefined;
      assertEntityId(key, id);

      const seen = stored.get(walk) ?? new Map<object, EntityId>();
      stored.set(walk, seen);

      // The same input object again: it is being stored, or was.
      if (seen.has(value)) {
        return id;
      }
      seen.set(value, id);

      const plain: Omit<Input, keyof Pairs> = value;
      const ids: InPart<Pairs> = {};
      storeInto(steps, value, ids, sink, walk);

      const entity: Stored = { ...plain, ...ids };
      const buckets: Record<Key, Dictionary<Stored>> = sink;
      const bucket: Dictionary<Stored> = buckets[key];
      const existing = bucket[id];
      // A later copy of the same entity wins, field by field.
      bucket[id] = existing === undefined ? entity : { ...existing, ...entity };

      return id;
    },

    addBuckets: (target, names, done) => {
      if (done.has(self)) {
        return;
      }
      done.add(self);

      const own: Partial<Record<Key, Dictionary<Stored>>> = target;
      own[key] = own[key] ?? {};
      names.add(key);

      addBucketsOf(steps, target, names, done);
    },

    describe: (into, done) => {
      if (done.has(self)) {
        return;
      }
      done.add(self);

      into.set(key, {
        fields: fieldsOf(steps),
        listPaths: listPathsOf(steps)
      });
      describeOf(steps, into, done);
    },

    // A list of this entity is a list relation, at the path of the list.
    listPaths: place => (place === 'element' ? [''] : []),

    // Where this entity stands, there is a relation to it.
    node: () => ({ kind: 'single', target })
  };

  return self;
};

// ---------------------------------------------------------------------
// A plain object with relations inside: `meta: { editors: [user] }`.
// ---------------------------------------------------------------------
const createObject = <
  Input extends object,
  Pairs extends PairsShape<Pairs>,
  Needs,
  Buckets,
  Paths,
  Links
>(
  steps: Steps<Pairs, Needs>
): Typed<
  {
    in: StoredOf<Input, Pairs>;
    out: NestedOf<Input, Pairs>;
    asField: ListPathsOf<Pairs>;
    links: FieldLinksOf<Pairs, '.'>;
  },
  Needs,
  Buckets,
  Paths,
  Links
> => ({
  resolve: (value, source, walk) => {
    const plain: Omit<Input, keyof Pairs> = value;
    const relations: OutPart<Pairs> = {};
    const result: NestedOf<Input, Pairs> = Object.assign(relations, plain);
    resolveInto(steps, value, relations, source, walk);

    return result;
  },

  store: (value, sink, walk) => {
    const plain: Omit<Input, keyof Pairs> = value;
    const ids: InPart<Pairs> = {};
    storeInto(steps, value, ids, sink, walk);
    const result: StoredOf<Input, Pairs> = { ...plain, ...ids };

    return result;
  },

  addBuckets: (target, names, done) =>
    addBucketsOf(steps, target, names, done),

  describe: (into, done) => describeOf(steps, into, done),

  // A plain object that is a field hands its list paths on. Inside a
  // list there is one such object per element, and no single path.
  listPaths: place => (place === 'field' ? listPathsOf(steps) : []),

  node: () => ({ kind: 'fields', fields: fieldsOf(steps) })
});

/**
 * Copies a relations object. A schema keeps the copy, never the object it
 * was given.
 *
 * 1. Why: a schema reads its relations at every walk. If it kept the
 *    caller's object, a field taken away or replaced in that object later
 *    would change what the schema does, without a word: the same data
 *    would be stored in another shape than before.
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
   *   it the entity can be put into a relation; it cannot be walked yet.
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
  ): Typed<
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
    type Needs = NeedsOfSelf<
      Input,
      Pairs & SelfPairs,
      Key,
      NeedsOf<Given> & AllOf<Marks>
    >;

    // The evidence, taken from the call.
    const asDeclared: (
      step: WorkedStep<Input, Pairs & SelfPairs, Needs, Key>
    ) => DeclaredStep<Input, Needs, Key> = this.same;

    // The entity as its own steps see it. It is looked up late: the
    // entity does not exist yet when its steps are made.
    const slot: { step?: DeclaredStep<Input, Needs, Key> } = {};
    const self = lazy((): DeclaredStep<Input, Needs, Key> => {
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
      Needs,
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
const isNestedAs = <P extends Pair>(
  output: unknown,
  sound: boolean
): output is P['out'] => sound;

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

export const denormalizeTyped = <P extends Pair, Needs>(
  input: P['in'],
  root: Typed<P, Needs>,
  entities: Needs
): P['out'] => {
  if (!isEntities(entities)) {
    throw new TypeError('denormalize: the entities are not buckets of entities.');
  }

  const walked = denormalizeFrom(input, root.node(), entities);
  const output: unknown = walked.output;

  if (!isNestedAs<P>(output, walked.sound)) {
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
const isStoredAs = <P extends Pair, Buckets>(
  output: unknown,
  sound: boolean
): output is { result: P['in']; entities: Buckets } => sound;

/**
 * Takes nested data apart, along a schema written with calls.
 *
 * 1. The walking is the plan walk's (`normalizeFrom`), along the plan the
 *    schema states.
 * 2. Every bucket the schema names is there afterwards, also one no
 *    entity went into. The type says so, and a compiled schema leaves
 *    such a bucket out.
 * 3. An entity without an id is an error. See `createTarget`.
 *
 * @param input - The nested data.
 * @param root - The schema that describes it.
 * @returns The result and the buckets, typed from the calls.
 * @throws {TypeError} When an entity has no id, or when the walk handed
 *   back data its plan does not describe.
 *
 * @example
 * const { result, entities } = normalizeTyped(posts, listOf(post));
 * // result                        => ['p1']
 * // entities.posts['p1']?.author  => 'u1'
 */

export const normalizeTyped = <
  P extends Pair,
  Needs extends object,
  Buckets extends Needs
>(
  input: P['out'],
  root: Typed<P, Needs, Buckets>
): { result: P['in']; entities: Buckets } => {
  const walked = normalizeFrom(input, root.node());

  // Every bucket the schema names is there, also one no entity went into.
  const names = new Set<string>();
  root.addBuckets({}, names, new Set<object>());
  for (const name of names) {
    walked.output.entities[name] ??= {};
  }

  const output: unknown = walked.output;

  if (!isStoredAs<P, Buckets>(output, walked.sound)) {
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
  Needs extends OwnBucket<Input, First & Second, Key>,
  Buckets,
  Paths,
  Links
>(
  key: Key,
  first: Steps<First, Needs>,
  second: Steps<Second, Needs>
): Typed<
  EntityPair<NestedOf<Input, First & Second>, Key>,
  Needs,
  Buckets,
  Paths,
  Links
> => {
  type Stored = StoredOf<Input, First & Second>;
  type Nested = NestedOf<Input, First & Second>;

  const built = new WeakMap<object, Map<EntityId, Nested>>();
  const stored = new WeakMap<object, Map<object, EntityId>>();
  // What a plan node of this entity leads to. See `createEntity`.
  const target = createTarget(key, () => [
    ...fieldsOf(first),
    ...fieldsOf(second)
  ]);

  const self: Typed<EntityPair<Nested, Key>, Needs, Buckets, Paths, Links> = {
    resolve: (id, source, walk) => {
      const seen = built.get(walk) ?? new Map<EntityId, Nested>();
      built.set(walk, seen);

      const known = seen.get(id);
      if (known !== undefined) {
        return known;
      }

      const buckets: OwnBucket<Input, First & Second, Key> = source;
      const entity = buckets[key][id];
      if (entity === undefined) {
        throw new TypeError(`Bucket "${key}": no entity is stored under "${id}".`);
      }

      const plain: Omit<Input, keyof (First & Second)> = entity;
      const relations: OutPart<First> & OutPart<Second> = {};
      // One object, noted before its relations are read. See `createEntity`.
      const result: Nested = Object.assign(relations, plain);
      seen.set(id, result);

      resolveInto(first, entity, relations, source, walk);
      resolveInto(second, entity, relations, source, walk);

      return result;
    },

    store: (value, sink, walk) => {
      const unchecked: unknown = value;
      const id = isRecord(unchecked) ? unchecked['id'] : undefined;
      assertEntityId(key, id);

      const seen = stored.get(walk) ?? new Map<object, EntityId>();
      stored.set(walk, seen);
      if (seen.has(value)) {
        return id;
      }
      seen.set(value, id);

      const plain: Omit<Input, keyof (First & Second)> = value;
      const ids: InPart<First> & InPart<Second> = {};
      storeInto(first, value, ids, sink, walk);
      storeInto(second, value, ids, sink, walk);

      const entity: Stored = { ...plain, ...ids };
      const buckets: OwnBucket<Input, First & Second, Key> = sink;
      const bucket: Dictionary<Stored> = buckets[key];
      const existing = bucket[id];
      bucket[id] = existing === undefined ? entity : { ...existing, ...entity };

      return id;
    },

    addBuckets: (target, names, done) => {
      if (done.has(self)) {
        return;
      }
      done.add(self);

      const own: Partial<OwnBucket<Input, First & Second, Key>> = target;
      own[key] = own[key] ?? {};
      names.add(key);

      addBucketsOf(first, target, names, done);
      addBucketsOf(second, target, names, done);
    },

    describe: (into, done) => {
      if (done.has(self)) {
        return;
      }
      done.add(self);

      into.set(key, {
        fields: [...fieldsOf(first), ...fieldsOf(second)],
        listPaths: [...listPathsOf(first), ...listPathsOf(second)]
      });
      describeOf(first, into, done);
      describeOf(second, into, done);
    },

    listPaths: place => (place === 'element' ? [''] : []),

    node: () => ({ kind: 'single', target })
  };

  return self;
};

type DeclaredStep<Input, Needs, Key extends string> = Typed<
  EntityPair<Input, Key>,
  Needs,
  unknown,
  unknown,
  unknown
>;
type WorkedStep<
  Input,
  All extends PairsShape<All>,
  Needs,
  Key extends string
> = Typed<
  EntityPair<NestedOf<Input, All>, Key>,
  Needs,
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

/**
 * Describes one or more schemas without knowing their types: every bucket
 * they reach, with the paths of its list relations.
 *
 * 1. It is the list paths of `planSteps`, and nothing more.
 *
 * @param roots - The schemas to start from.
 * @returns The list relation paths by bucket name.
 *
 * @example
 * describeSteps([listOf(post)]).get('posts'); // ['comments', 'meta.editors']
 * describeSteps([listOf(post)]).get('users'); // []
 * describeSteps([listOf(post)]).get('drafts'); // undefined
 */
export const describeSteps = (
  roots: readonly SomeStep[]
): Map<string, readonly string[]> => {
  const into = new Map<string, readonly string[]>();
  for (const [bucket, { listPaths }] of planSteps(roots)) {
    into.set(bucket, listPaths);
  }
  return into;
};

/**
 * Plans one or more schemas without knowing their types: every bucket
 * they reach, with all its relations.
 *
 * 1. `fields` are the relations of a bucket as a tree: single relations
 *    and list relations, also inside plain objects and inside lists, each
 *    with the bucket it leads to.
 * 2. `listPaths` are the paths of the list relations that are reached
 *    through fields only. They are what `describeSteps` hands out.
 * 3. It is the plan the engine makes of its schemas (`compileSchema`).
 *    Where a relation leads, there is the entity it leads to, which has a
 *    `key` and a plan of its own.
 *
 * @param roots - The schemas to start from.
 * @returns The plan of every bucket, by bucket name.
 *
 * @example
 * const planned = planSteps([listOf(post)]);
 * planned.get('posts');
 * // { fields: [
 * //     { field: 'author',
 * //       node: { kind: 'single', target: the entity of `users` } },
 * //     { field: 'comments',
 * //       node: { kind: 'list', target: the entity of `comments` } }
 * //   ],
 * //   listPaths: ['comments'] }
 * planned.get('drafts'); // undefined
 */
export const planSteps = (
  roots: readonly SomeStep[]
): Map<string, BucketPlan> => {
  const into = new Map<string, BucketPlan>();
  const done = new Set<object>();
  for (const root of roots) {
    root.describe(into, done);
  }
  return into;
};
