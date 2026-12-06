import type {
  EntityDefinition,
  EntitySchemaNode,
  ObjectSchemaNode,
  SchemaNode
} from './types';
import { isArraySchema, isEntitySchema, nonNullable } from './utils';
import { stringKeysOf } from '../utils/type-utils';

// ============================================================================
// THE SCHEMA PLAN (the relations of a schema, worked out once)
// ============================================================================
//
// A schema states which fields of an entity are relations. This file reads
// that statement and turns it into a plan.
//
// Who makes a plan, and when: the schema itself, once, at the moment it is
// locked (`schema.lockDefinition()`, which calls `compilePlan`). The schema
// carries the plan from then on; `normalize`, `denormalize` and the adapter
// read it from the schema (`schema.plan`) and work nothing out.
//
// The plan holds the relations in two forms, made from one reading:
//
//   1. a tree of plan nodes, of the same shape as the schema. `normalize`
//      and `denormalize` follow it.
//   2. the slots: the relations of that tree as a flat list, each with the
//      way to it. The adapter and `define` read those.
//
// The examples in this file share one schema:
//
//   const order = schema<Order>().entity('orders', {
//     customer: user,            // one entity
//     tags: [tag],               // a list of entities
//     meta: { editors: [user] }, // a relation inside a plain object
//     items: [{ product }]       // a relation inside a list of plain objects
//   });

/**
 * FieldStep
 * ---------
 * One step on the way to a relation: go into a field.
 *
 * @example
 * // the way to `meta.editors` is two field steps:
 * // [{ field: 'meta' }, { field: 'editors' }]
 */
export type FieldStep = { field: string };

/**
 * EachStep
 * --------
 * One step on the way to a relation: the value here is a list, and the way
 * goes on once for each of its elements.
 *
 * 1. It appears where a list holds plain objects (or further lists) and
 *    the relation sits inside them.
 * 2. It does not appear for a list of entities. That list is the relation
 *    itself, a slot of kind `entityList`.
 *
 * @example
 * // the way to the product of each item, `items[].product`:
 * // [{ field: 'items' }, { each: true }, { field: 'product' }]
 */
export type EachStep = { each: true };

/**
 * SlotStep
 * --------
 * One step on the way from an entity to a relation inside it: into a field
 * (`FieldStep`), or once for each element of a list (`EachStep`).
 *
 * @example
 * // 'field' in step  -> a FieldStep
 * // otherwise        -> an EachStep
 */
export type SlotStep = FieldStep | EachStep;

/**
 * The kinds of a plan node. A kind says what a schema declares at one
 * spot; it is the same for the nested and for the stored form of the data.
 */
export const PlanKind = {
  /**
   * One entity.
   *
   * 1. In a schema: an entity schema, one made with `schema().entity(…)`.
   * 2. In nested data: the entity, an object with an id.
   * 3. In stored data: the id of that entity.
   *
   * @example
   * type User = { id: string; name: string };
   * type Order = { id: string; customer: User };
   *
   * const user = schema<User>().entity('users');
   * const order = schema<Order>().entity('orders', {
   *   customer: user // ENTITY
   * });
   *
   * // nested: { id: 'o1', customer: { id: 'u1', name: 'Ada' } }
   * // stored: { id: 'o1', customer: 'u1' }
   */
  ENTITY: 'entity',

  /**
   * A list of entities.
   *
   * 1. In a schema: a list with one element, and that element is an
   *    entity schema.
   * 2. In nested data: a list of entities.
   * 3. In stored data: the list of their ids, in the same order.
   *
   * @example
   * type Tag = { id: string };
   * type Order = { id: string; tags: Tag[] };
   *
   * const tag = schema<Tag>().entity('tags');
   * const order = schema<Order>().entity('orders', {
   *   tags: [tag] // ENTITY_LIST
   * });
   *
   * // nested: { id: 'o1', tags: [{ id: 't1' }, { id: 't2' }] }
   * // stored: { id: 'o1', tags: ['t1', 't2'] }
   */
  ENTITY_LIST: 'entityList',

  /**
   * A list whose elements are not entities.
   *
   * 1. In a schema: a list whose element is a plain object or another
   *    list, or a list without an element (`[]`).
   * 2. In nested and in stored data: the same list. Nothing is put in
   *    the place of the list or of one of its elements.
   * 3. The two forms differ only inside the elements, where the kind of
   *    the element says so.
   *
   * @example
   * type Product = { id: string };
   * type Item = { quantity: number; product: Product };
   * type Order = { id: string; items: Item[] };
   *
   * const product = schema<Product>().entity('products');
   * const order = schema<Order>().entity('orders', {
   *   items: [{ product }] // PLAIN_LIST; its element is a PLAIN_OBJECT
   * });
   *
   * // nested: { id: 'o1', items: [{ quantity: 2, product: { id: 'p1' } }] }
   * // stored: { id: 'o1', items: [{ quantity: 2, product: 'p1' }] }
   */
  PLAIN_LIST: 'plainList',

  /**
   * An object that is not an entity: it has no id and no bucket.
   *
   * 1. In a schema: an object written out field by field, `{ … }`.
   * 2. In nested and in stored data: the same object, with the same
   *    fields.
   * 3. The two forms differ only in its fields, where the kind of each
   *    field says so.
   *
   * @example
   * type User = { id: string; name: string };
   * type Meta = { text: string; reviewer: User };
   * type Order = { id: string; meta: Meta };
   *
   * const user = schema<User>().entity('users');
   * const order = schema<Order>().entity('orders', {
   *   meta: { reviewer: user } // PLAIN_OBJECT; `reviewer` is an ENTITY
   * });
   *
   * // nested: { id: 'o1',
   * //           meta: { text: 'checked', reviewer: { id: 'u2', name: 'Bob' } } }
   * // stored: { id: 'o1', meta: { text: 'checked', reviewer: 'u2' } }
   */
  PLAIN_OBJECT: 'plainObject'
} as const;

/**
 * The name of a kind, derived from `PlanKind`.
 */
export type PlanKindType = (typeof PlanKind)[keyof typeof PlanKind];

/**
 * SlotKind
 * --------
 * What a relation slot holds.
 *
 * 1. `entity`: one entity. In normalized data, one id.
 * 2. `entityList`: a list of entities. In normalized data, a list of ids.
 *
 * @example
 * // customer: user   -> 'entity'
 * // tags: [tag]      -> 'entityList'
 */
export type SlotKind = typeof PlanKind.ENTITY | typeof PlanKind.ENTITY_LIST;

/**
 * RelationSlot
 * ------------
 * One relation of an entity: where it sits, what it holds, where it leads.
 *
 * 1. `steps` is the way from the entity to the relation. It is what code
 *    follows.
 * 2. `path` is the same way written as text, for messages and for looking
 *    a slot up: fields joined with a dot, `[]` after a list that is gone
 *    through element by element.
 * 3. `kind` says whether the slot holds one entity or a list of them.
 * 4. `target` is the schema of the entities the slot holds. It is the
 *    schema itself, not its bucket name, so that the next step of a walk
 *    needs no look-up.
 *
 * @example
 * // customer: user
 * // { path: 'customer', steps: [{ field: 'customer' }],
 * //   kind: 'entity', target: user }
 *
 * @example
 * // items: [{ product }]
 * // { path: 'items[].product',
 * //   steps: [{ field: 'items' }, { each: true }, { field: 'product' }],
 * //   kind: 'entity', target: product }
 */
export type RelationSlot = {
  path: string;
  steps: readonly SlotStep[];
  kind: SlotKind;
  target: EntitySchemaNode;
};

/**
 * EntityPlanNode
 * --------------
 * The plan node of an entity schema: the value at this place is one
 * entity. In normalized data it is one id.
 *
 * 1. `target` is the schema of that entity.
 * 2. The relations of that entity are not below this node. They are in
 *    the plan of `target`.
 *
 * @example
 * // customer: user
 * // { kind: 'entity', target: user }
 */
export type EntityPlanNode = {
  kind: typeof PlanKind.ENTITY;
  target: EntitySchemaNode;
};

/**
 * EntityListPlanNode
 * ------------------
 * The plan node of a list schema whose element is an entity schema: the
 * value at this place is a list of entities. In normalized data it is a
 * list of ids.
 *
 * 1. `target` is the schema of those entities.
 *
 * @example
 * // tags: [tag]
 * // { kind: 'entityList', target: tag }
 */
export type EntityListPlanNode = {
  kind: typeof PlanKind.ENTITY_LIST;
  target: EntitySchemaNode;
};

/**
 * PlainListPlanNode
 * -----------------
 * The plan node of a list schema with any other element: the list is gone
 * through element by element.
 *
 * 1. `element` is the plan node of the element schema. Every element of
 *    the list is looked at by it.
 * 2. A list schema without an element (`[]`) has no `element`. Nothing
 *    inside such a list is looked at.
 *
 * @example
 * // items: [{ product }]
 * // { kind: 'plainList', element: { kind: 'plainObject', fields: [product] } }
 *
 * @example
 * // grid: [[tag]]
 * // { kind: 'plainList', element: { kind: 'entityList', target: tag } }
 *
 * @example
 * // notes: []
 * // { kind: 'plainList', element: undefined }
 */
export type PlainListPlanNode = {
  kind: typeof PlanKind.PLAIN_LIST;
  element: PlanNode | undefined;
};

/**
 * PlanField
 * ---------
 * One field of a plain object schema, or of a definition, with the plan
 * node of the schema declared for it.
 *
 * @example
 * // meta: { editors: [user] }, the field `editors` inside `meta`:
 * // { field: 'editors', node: { kind: 'entityList', target: user } }
 */
export type PlanField = {
  field: string;
  node: PlanNode;
};

/**
 * PlainObjectPlanNode
 * -------------------
 * The plan node of a plain object schema: the value at this place is a
 * plain object, and some of its fields have a schema.
 *
 * 1. `fields` are those fields, in the order of the schema.
 * 2. A field whose schema is `undefined` is left out.
 * 3. A schema without fields (`{}`) gives a node without fields.
 *
 * @example
 * // meta: { editors: [user], reviewer: user }
 * // { kind: 'plainObject', fields: [
 * //   { field: 'editors', node: { kind: 'entityList', target: user } },
 * //   { field: 'reviewer', node: { kind: 'entity', target: user } }
 * // ] }
 */
export type PlainObjectPlanNode = {
  kind: typeof PlanKind.PLAIN_OBJECT;
  fields: readonly PlanField[];
};

/**
 * PlanNode
 * --------
 * What the plan knows about one schema node. The plan nodes of a schema
 * form a tree of the same shape as the schema.
 *
 * 1. A schema node is one of three things: an entity schema, a list
 *    schema or a plain object schema. A walk that reads schema nodes has
 *    to find out which, for every value it meets. A plan node says it in
 *    `kind`, worked out once.
 * 2. `entity` and `entityList` are the relations. They are the leaves of
 *    the tree: there a walk goes on into another entity.
 * 3. `plainList` and `plainObject` are the way to the relations, through
 *    lists and plain objects.
 * 4. The tree holds everything the schema declares, also a branch that
 *    has no relation in it.
 *
 * @example
 * // order = { customer: user, tags: [tag], items: [{ product }] }
 * //
 * // plainObject
 * // ├─ customer   entity     -> user
 * // ├─ tags       entityList -> tag
 * // └─ items      plainList
 * //               └─ plainObject
 * //                  └─ product   entity -> product
 */
export type PlanNode =
  | EntityPlanNode
  | EntityListPlanNode
  | PlainListPlanNode
  | PlainObjectPlanNode;

/**
 * EntityPlan
 * ----------
 * Everything that is worked out in advance about one entity schema.
 *
 * 1. `slots` are its relations, in the order of the definition.
 * 2. `fields` are the fields of its definition, each with its plan node.
 *    They hold the same relations as `slots`, as a tree. The walks follow
 *    them.
 * 3. `listPaths` are the paths of the list relations that are reached
 *    through fields only: `tags`, `meta.editors`. An entity has one such
 *    list per path, and the adapter stores each as a list of its own. A
 *    list behind a list of plain objects (`items[].parts`) is not one of
 *    them: there is one list per item, and no single path to it.
 * 4. `definition` is the definition object the plan was made from.
 * 5. `schema` is the entity schema the plan belongs to.
 *
 * @example
 * // order.plan
 * // { schema: order, definition: order.definition,
 * //   slots: [customer, tags, meta.editors, items[].product],
 * //   fields: [customer entity, tags entityList, meta plainObject,
 * //            items plainList],
 * //   listPaths: ['tags', 'meta.editors'] }
 */
export type EntityPlan = {
  schema: EntitySchemaNode;
  definition: EntityDefinition;
  slots: readonly RelationSlot[];
  fields: readonly PlanField[];
  listPaths: readonly string[];
};

/**
 * BucketPlan
 * ----------
 * What code that knows buckets by name is told about one bucket.
 *
 * 1. `fields` are the relations of the bucket as a tree. Every relation
 *    leads to an entity, which names its bucket in `key`.
 * 2. `listPaths` are the paths of the list relations that are reached
 *    through fields only, as in `EntityPlan`.
 * 3. An `EntityPlan` is a bucket plan: it has both.
 *
 * @example
 * // posts
 * // { fields: [author entity -> users, comments entityList -> comments],
 * //   listPaths: ['comments'] }
 */
export type BucketPlan = {
  fields: readonly PlanField[];
  listPaths: readonly string[];
};

/** The one each step there is; it carries nothing to tell two apart. */
const EACH_STEP: EachStep = { each: true };

/**
 * Tells the two kinds of step apart.
 *
 * @param step A step of a slot.
 * @returns `true` for a step into a field, `false` for an each step.
 *
 * @example
 * isFieldStep({ field: 'items' }); // true
 * isFieldStep({ each: true });     // false
 */
export const isFieldStep = (step: SlotStep): step is FieldStep =>
  'field' in step;

/**
 * Writes the way to a slot as text.
 *
 * 1. Fields are joined with a dot.
 * 2. An each step adds `[]` to what came before it.
 * 3. No steps give the empty text: the value itself is the relation, as it
 *    is for a root schema that is an entity or a list of entities.
 *
 * @param steps The way to the slot.
 * @returns The path.
 *
 * @example
 * pathOf([{ field: 'meta' }, { field: 'editors' }]);
 * // 'meta.editors'
 * pathOf([{ field: 'items' }, { each: true }, { field: 'product' }]);
 * // 'items[].product'
 * pathOf([]);
 * // ''
 */
const pathOf = (steps: readonly SlotStep[]): string => {
  let path = '';

  for (const step of steps) {
    if (!isFieldStep(step)) {
      path += '[]';
      continue;
    }

    path = path === '' ? step.field : `${path}.${step.field}`;
  }

  return path;
};

/**
 * The plan node of a plain object schema: one field per field of the
 * schema that has a schema node.
 *
 * 1. The fields come in the order of the schema.
 * 2. A field whose schema is `undefined` is left out.
 * 3. A definition is a plain object schema. This is what reads it.
 *
 * @param schema The plain object schema, or the definition of an entity.
 * @returns Its `plainObject` node.
 *
 * @example
 * compileFields({ author: user, comments: [comment], draft: undefined });
 * // { kind: 'plainObject', fields: [
 * //   { field: 'author', node: { kind: 'entity', target: user } },
 * //   { field: 'comments', node: { kind: 'entityList', target: comment } }
 * // ] }
 */
const compileFields = (schema: ObjectSchemaNode): PlainObjectPlanNode => {
  const fields: PlanField[] = [];

  for (const field of stringKeysOf(schema)) {
    const fieldSchema = schema[field];

    if (nonNullable(fieldSchema)) {
      fields.push({ field, node: compileNode(fieldSchema) });
    }
  }

  return { kind: PlanKind.PLAIN_OBJECT, fields };
};

/**
 * The plan node of one schema node. This is the one place that decides
 * what a relation is.
 *
 * 1. An entity schema is a relation of kind `entity`. The tree ends here:
 *    the relations of that entity belong to its own plan.
 * 2. A list schema whose element is an entity schema is a relation of kind
 *    `entityList`.
 * 3. A list schema with any other element is a `plainList` node around
 *    the node of that element. A list schema without an element (`[]`) is
 *    a `plainList` node without one.
 * 4. A plain object schema is a `plainObject` node (`compileFields`).
 * 5. Nothing is kept here. The tree of a definition is kept in the plan
 *    of its schema. The node of a root schema is kept with the prepared
 *    root (`prepareSchemasOf`).
 *
 * @param schema The schema node.
 * @returns Its plan node.
 *
 * @example
 * compileNode(user);          // { kind: 'entity', target: user }
 * compileNode([tag]);         // { kind: 'entityList', target: tag }
 * compileNode([{ product }]);
 * // { kind: 'plainList', element: plainObject node }
 * compileNode([]);            // { kind: 'plainList', element: undefined }
 * compileNode({ me: user });  // { kind: 'plainObject', fields: [me entity] }
 */
export const compileNode = (schema: SchemaNode): PlanNode => {
  if (isEntitySchema(schema)) {
    return { kind: PlanKind.ENTITY, target: schema };
  }

  if (isArraySchema(schema)) {
    const [elementSchema] = schema;

    if (elementSchema === undefined) {
      return { kind: PlanKind.PLAIN_LIST, element: undefined };
    }

    if (isEntitySchema(elementSchema)) {
      return { kind: PlanKind.ENTITY_LIST, target: elementSchema };
    }

    return { kind: PlanKind.PLAIN_LIST, element: compileNode(elementSchema) };
  }

  return compileFields(schema);
};

/**
 * Collects the relation slots below one plan node: the relations of the
 * tree, each with the way to it.
 *
 * 1. An `entity` or an `entityList` node is a slot. The way to it is the
 *    steps taken so far.
 * 2. A `plainList` node adds an each step and goes on with its element. A
 *    `plainList` node without an element has nothing below it.
 * 3. A `plainObject` node goes on field by field, with a field step each.
 *
 * @param node The plan node to look at.
 * @param steps The way from the entity to this node.
 * @param slots The list the slots are added to, in the order they are
 *   found.
 *
 * @example
 * // node = fields of { tags: [tag], items: [{ product }] }, steps = []
 * // adds: tags (entityList -> tag), items[].product (entity -> product)
 */
const collectSlots = (
  node: PlanNode,
  steps: readonly SlotStep[],
  slots: RelationSlot[]
): void => {
  switch (node.kind) {
    case PlanKind.ENTITY:
    case PlanKind.ENTITY_LIST:
      slots.push({
        path: pathOf(steps),
        steps,
        kind: node.kind,
        target: node.target
      });
      return;

    case PlanKind.PLAIN_LIST:
      if (node.element !== undefined) {
        collectSlots(node.element, [...steps, EACH_STEP], slots);
      }
      return;

    case PlanKind.PLAIN_OBJECT:
      for (const { field, node: fieldNode } of node.fields) {
        collectSlots(fieldNode, [...steps, { field }], slots);
      }
      return;
  }
};

/**
 * Says whether a slot is a list relation with one dotted path to it.
 *
 * 1. It has to hold a list of entities, not one entity.
 * 2. Every step to it has to be a step into a field. A step through the
 *    elements of a list of plain objects gives one list per element, and
 *    no single path names one of them.
 *
 * @param slot A relation slot.
 * @returns `true` for a list slot behind field steps only.
 *
 * @example
 * // post: { author: user, comments: [comment], meta: { editors: [user] } }
 * // order: { groups: [{ members: [user] }] }
 * hasListPath(comments);     // true:  'comments'
 * hasListPath(metaEditors);  // true:  'meta.editors'
 * hasListPath(author);       // false: one entity
 * hasListPath(groupMembers); // false: 'groups[].members'
 */
const hasListPath = (slot: RelationSlot): boolean =>
  slot.kind === PlanKind.ENTITY_LIST && slot.steps.every(isFieldStep);

/**
 * Makes the plan of one definition.
 *
 * 1. It is called by the schema: once when it is locked
 *    (`lockDefinition`), and by `define` on a locked schema, to look at
 *    the definition it was asked for.
 * 2. The definition is read once: the tree first (`compileFields`), then
 *    the slots and the list paths from that tree (`planFromFields`).
 * 3. Only the relations of this entity are in the plan. The entities they
 *    lead to have plans of their own, which are not read here.
 * 4. Nothing is kept here. The schema keeps the plan and hands it out
 *    (`schema.plan`).
 *
 * @param schema The entity schema the plan is for.
 * @param definition The definition to read: the one the schema has, or
 *   the one a `define` is about to put in place.
 * @returns The plan.
 *
 * @example
 * compilePlan(post, { author: user, comments: [comment] });
 * // { schema: post, definition: { author, comments },
 * //   slots: [author entity, comments entityList],
 * //   fields: [author entity, comments entityList],
 * //   listPaths: ['comments'] }
 */
export const compilePlan = (
  schema: EntitySchemaNode,
  definition: EntityDefinition
): EntityPlan =>
  planFromFields(schema, definition, compileFields(definition).fields);

/**
 * planFromFields
 * --------------
 * Makes the plan of one entity from its relations as a tree: the slots and
 * the list paths are read off that tree.
 *
 * 1. It is the second half of `compilePlan`. The first half works the tree
 *    out from a definition, by looking at what kind of thing each entry is.
 * 2. A tree that is stated, not worked out, needs only this half: a schema
 *    whose every kind was said by a call (`listOf`, `object`) has its tree
 *    already.
 *
 * @param schema The entity schema the plan is for.
 * @param definition The definition the plan belongs to.
 * @param fields The relations of the entity, as a tree.
 * @returns The plan.
 *
 * @example
 * planFromFields(post, definition, [
 *   { field: 'author', node: { kind: 'entity', target: user } },
 *   { field: 'comments', node: { kind: 'entityList', target: comment } }
 * ]);
 * // { schema: post, definition,
 * //   slots: [author entity, comments entityList],
 * //   fields: [author entity, comments entityList],
 * //   listPaths: ['comments'] }
 */
export const planFromFields = (
  schema: EntitySchemaNode,
  definition: EntityDefinition,
  fields: readonly PlanField[]
): EntityPlan => {
  const slots: RelationSlot[] = [];
  collectSlots({ kind: PlanKind.PLAIN_OBJECT, fields }, [], slots);

  return {
    schema,
    definition,
    slots,
    fields,
    listPaths: slots.filter(hasListPath).map(slot => slot.path)
  };
};

/**
 * SlotChanges
 * -----------
 * How the relations of one plan differ from those of another, as the
 * paths of the slots concerned.
 *
 * 1. `added`: slots the second plan has and the first does not.
 * 2. `removed`: slots the first has and the second does not.
 * 3. `changed`: slots both have, with another kind or another target.
 *
 * @example
 * // from { author: user } to { author: member, comments: [comment] }
 * // { added: ['comments'], removed: [], changed: ['author'] }
 */
export type SlotChanges = {
  added: readonly string[];
  removed: readonly string[];
  changed: readonly string[];
};

/**
 * Compares the relations of two plans, by their slots.
 *
 * 1. Slots are matched by their path.
 * 2. Two slots with the same path are the same relation when they have the
 *    same kind and lead to the same schema object.
 * 3. The order of the slots does not matter.
 *
 * @param before The slots of the plan a schema has.
 * @param after The slots of the plan it would get.
 * @returns What differs. Three empty lists mean the same relations.
 *
 * @example
 * // before: the plan of { author: user }
 * // after:  the plan of { author: user, comments: [comment] }
 * compareRelations(before.slots, before.slots);
 * // { added: [], removed: [], changed: [] }
 * compareRelations(before.slots, after.slots);
 * // { added: ['comments'], removed: [], changed: [] }
 */
export const compareRelations = (
  before: readonly RelationSlot[],
  after: readonly RelationSlot[]
): SlotChanges => {
  const slotsBefore = new Map<string, RelationSlot>();
  for (const slot of before) {
    slotsBefore.set(slot.path, slot);
  }

  const added: string[] = [];
  const changed: string[] = [];

  for (const slot of after) {
    const known = slotsBefore.get(slot.path);
    slotsBefore.delete(slot.path);

    if (known === undefined) {
      added.push(slot.path);
    } else if (known.kind !== slot.kind || known.target !== slot.target) {
      changed.push(slot.path);
    }
  }

  // What is left was not met in `after`.
  return { added, removed: [...slotsBefore.keys()], changed };
};

/**
 * Says whether a comparison found a difference.
 *
 * @param changes The result of `compareRelations`.
 * @returns `true` when a slot was added, removed or changed.
 *
 * @example
 * hasSlotChanges({ added: [], removed: [], changed: [] });           // false
 * hasSlotChanges({ added: ['comments'], removed: [], changed: [] }); // true
 */
export const hasSlotChanges = (changes: SlotChanges): boolean => {
  const { added, removed, changed } = changes;

  return added.length > 0 || removed.length > 0 || changed.length > 0;
};

/**
 * Writes a comparison as text, for an error message.
 *
 * 1. The three kinds of change come in the order added, removed, changed.
 *    A kind without a path is left out.
 * 2. Paths are quoted and separated by commas, kinds by semicolons.
 *
 * @param changes The result of `compareRelations`.
 * @returns The text.
 *
 * @example
 * describeSlotChanges({
 *   added: ['comments', 'tags'], removed: [], changed: []
 * });
 * // 'added: "comments", "tags"'
 * describeSlotChanges({ added: ['lead'], removed: ['members'], changed: [] });
 * // 'added: "lead"; removed: "members"'
 */
export const describeSlotChanges = (changes: SlotChanges): string => {
  const { added, removed, changed } = changes;
  const parts: string[] = [];
  const quoted = (paths: readonly string[]): string =>
    paths.map(path => `"${path}"`).join(', ');

  if (added.length > 0) {
    parts.push(`added: ${quoted(added)}`);
  }
  if (removed.length > 0) {
    parts.push(`removed: ${quoted(removed)}`);
  }
  if (changed.length > 0) {
    parts.push(`changed: ${quoted(changed)}`);
  }

  return parts.join('; ');
};

/**
 * Goes from compiled roots to every entity schema that can be reached, and
 * notes the plan of each bucket.
 *
 * 1. From a root the way goes to the entity schemas its relations lead to,
 *    and from an entity schema on to the targets of its slots. Schemas
 *    that point at each other are visited once.
 * 2. Of two entity schemas with the same bucket name, the one met first is
 *    kept. Roots are gone through in the order given, and each level
 *    before the next.
 * 3. The plan of every schema met is read. Compiled schemas were locked
 *    before, when the roots were prepared (`prepareSchemasOf`). A schema
 *    written with calls has its plan from the start.
 * 4. It starts from plan nodes, not from schemas. So it serves whoever
 *    has roots as plan nodes: a compiled schema, and a schema written
 *    with calls (`createPlanResolver`).
 *
 * @param roots The plan nodes of the root schemas.
 * @returns The plans, by bucket name.
 *
 * @example
 * indexBuckets([compileNode([post])]);
 * // posts -> post.plan, users -> user.plan, comments -> comment.plan
 */
export const indexBuckets = (
  roots: readonly PlanNode[]
): ReadonlyMap<string, EntityPlan> => {
  const rootSlots: RelationSlot[] = [];
  for (const root of roots) {
    collectSlots(root, [], rootSlots);
  }

  const plans = new Map<string, EntityPlan>();
  const visited = new Set<EntitySchemaNode>();
  // The entity schemas still to visit. It grows while it is gone through.
  const queue = rootSlots.map(slot => slot.target);

  for (const schema of queue) {
    if (visited.has(schema)) {
      continue;
    }
    visited.add(schema);

    const { plan } = schema;

    if (!plans.has(schema.key)) {
      plans.set(schema.key, plan);
    }

    for (const slot of plan.slots) {
      queue.push(slot.target);
    }
  }

  return plans;
};

/**
 * Collects the entity schemas the relations below one plan node lead to.
 *
 * @param node The plan node to look at.
 * @param targets The list the schemas are added to.
 *
 * @example
 * // node = fields of { feed: [post], me: user }
 * // adds: post, user
 */
const collectTargets = (node: PlanNode, targets: EntitySchemaNode[]): void => {
  switch (node.kind) {
    case PlanKind.ENTITY:
    case PlanKind.ENTITY_LIST:
      targets.push(node.target);
      return;

    case PlanKind.PLAIN_LIST:
      if (node.element !== undefined) {
        collectTargets(node.element, targets);
      }
      return;

    case PlanKind.PLAIN_OBJECT:
      for (const { node: fieldNode } of node.fields) {
        collectTargets(fieldNode, targets);
      }
      return;
  }
};

/**
 * The entity schemas that were locked together with every schema they
 * reach.
 *
 * 1. A schema in here is locked, and so is everything it leads to. Its
 *    relations can no longer change, so what it reaches can no longer
 *    change either: it never has to be gone through again.
 * 2. The set holds its members weakly.
 */
const reachedSchemas = new WeakSet<EntitySchemaNode>();

/**
 * Locks every entity schema that can be reached from the given ones. This
 * is the freeze: each of them compiles its plan here, once.
 *
 * 1. From a schema the way goes on to the targets of its slots. Schemas
 *    that point at each other are visited once.
 * 2. A schema that was gone through before is skipped, with all it leads
 *    to (`reachedSchemas`). Preparing a second root over the same schemas
 *    therefore costs one look per target.
 *
 * @param targets The entity schemas to start from.
 *
 * @example
 * lockReachable([post]);
 * // locked, and with that compiled: post, user, comment
 * lockReachable([post]);
 * // nothing left to do
 */
const lockReachable = (targets: readonly EntitySchemaNode[]): void => {
  // The entity schemas still to visit. It grows while it is gone through.
  const queue = [...targets];

  for (const schema of queue) {
    if (reachedSchemas.has(schema)) {
      continue;
    }
    reachedSchemas.add(schema);

    // THE FREEZE: the one place in the library that locks a schema. Its
    // plan is compiled here, once.
    schema.lockDefinition();

    for (const slot of schema.plan.slots) {
      queue.push(slot.target);
    }
  }
};

/**
 * The roots prepared so far: the root schema object, and the plan node it
 * was compiled to.
 *
 * 1. A root that was prepared is found again by the object itself: the
 *    same entity schema, the same list, the same plain object.
 * 2. The table holds its keys weakly: a root nobody uses any more is given
 *    up together with its node.
 */
const preparedRoots = new WeakMap<SchemaNode, PlanNode>();

/**
 * Prepares a root schema: the one step after which a schema is only
 * walked.
 *
 * 1. The root is compiled to its plan node, and every schema it reaches
 *    is locked (`lockReachable`), which compiles the plan of each. All
 *    relations have to be defined before a root is prepared.
 * 2. It happens once per root object. The node is remembered for that
 *    object, and every later call hands it out again: `normalize` and
 *    `denormalize` then compile nothing, however often they are called.
 * 3. Who prepares: an adapter when it is created, for the schema it is
 *    bound to; `normalize` and `denormalize` at their first call with a
 *    root.
 * 4. A root is found again by the object, not by its content. A list or
 *    plain object written anew in every call (`normalize(data, [post])`)
 *    is a new root every time: its own few nodes are compiled every time.
 *    The schemas it reaches are not gone through again. Keeping such a
 *    root in a constant avoids the rest. An entity schema is always the
 *    same object.
 * 5. A root that was prepared is read once. Changing a list or plain
 *    object in place afterwards is not seen.
 *
 * @param schema The root schema.
 * @returns The plan node of the root. A walk starts from it.
 *
 * @example
 * const feed = [post];
 * prepareSchemasOf(feed);              // { kind: 'entityList', target: post }
 * prepareSchemasOf(feed) === prepareSchemasOf(feed); // true
 * post.define({ tags: [tag] });        // TypeError: locked
 */
export const prepareSchemasOf = (schema: SchemaNode): PlanNode => {
  const known = preparedRoots.get(schema);

  if (known !== undefined) {
    return known;
  }

  const node = compileNode(schema);
  const targets: EntitySchemaNode[] = [];
  collectTargets(node, targets);
  lockReachable(targets);
  preparedRoots.set(schema, node);

  return node;
};
