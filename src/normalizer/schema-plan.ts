import type { EntityDefinition, EntitySchemaNode, SchemaNode } from './types';
import { isArraySchema, isEntitySchema, nonNullable } from './utils';
import { stringKeysOf } from '../utils/type-utils';

// ============================================================================
// THE SCHEMA PLAN (the relations of a schema, worked out once)
// ============================================================================
//
// A schema states which fields of an entity are relations. This file reads
// that statement once per definition and keeps the result, the plan.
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
 *    itself, a slot of kind `list`.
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
 * SlotKind
 * --------
 * What a relation slot holds.
 *
 * 1. `single`: one entity. In normalized data, one id.
 * 2. `list`: a list of entities. In normalized data, a list of ids.
 *
 * @example
 * // customer: user   -> 'single'
 * // tags: [tag]      -> 'list'
 */
export type SlotKind = 'single' | 'list';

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
 * //   kind: 'single', target: user }
 *
 * @example
 * // items: [{ product }]
 * // { path: 'items[].product',
 * //   steps: [{ field: 'items' }, { each: true }, { field: 'product' }],
 * //   kind: 'single', target: product }
 */
export type RelationSlot = {
  path: string;
  steps: readonly SlotStep[];
  kind: SlotKind;
  target: EntitySchemaNode;
};

/**
 * EntityPlan
 * ----------
 * Everything that is worked out in advance about one entity schema.
 *
 * 1. `slots` are its relations, in the order of the definition.
 * 2. `definition` is the definition object the plan was made from. A
 *    `define` puts another object in place; the plan for that one is made
 *    anew, and this plan is no longer handed out for the schema.
 * 3. `schema` is the entity schema the plan belongs to.
 *
 * @example
 * // compileEntity(order)
 * // { schema: order, definition: order.definition,
 * //   slots: [customer, tags, meta.editors, items[].product] }
 */
export type EntityPlan = {
  schema: EntitySchemaNode;
  definition: EntityDefinition;
  slots: readonly RelationSlot[];
};

/**
 * SchemaPlan
 * ----------
 * The plans of every bucket that can be reached from one or more root
 * schemas, found by bucket name. It is what an adapter asks, which knows
 * buckets by name and not by schema.
 *
 * @example
 * const plan = compileSchema([[order]]);
 * plan.entity('orders');   // the plan of `order`
 * plan.entity('products'); // the plan of `product`, reached through items
 * plan.entity('drafts');   // undefined: no root reaches such a bucket
 */
export type SchemaPlan = {
  /**
   * The plan of one bucket.
   *
   * @param bucketKey The name of the bucket.
   * @returns The plan of the entity schema stored in that bucket, or
   *   `undefined` when no root reaches such a bucket.
   */
  entity(bucketKey: string): EntityPlan | undefined;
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
 * Collects the relation slots below one schema node. This is the one place
 * that decides what a relation is.
 *
 * 1. An entity schema is a relation of kind `single`. The way ends here:
 *    the relations of that entity belong to its own plan.
 * 2. A list schema whose element is an entity schema is a relation of kind
 *    `list`.
 * 3. A list schema with any other element is gone through element by
 *    element: an each step is added and the element schema is looked at.
 * 4. A list schema without an element (`[]`) declares nothing.
 * 5. A plain object schema is gone through field by field. A field whose
 *    schema is `undefined` is left out.
 *
 * @param node The schema node to look at.
 * @param steps The way from the entity to this node.
 * @param slots The list the slots are added to, in the order they are
 *   found.
 *
 * @example
 * // node = { tags: [tag], items: [{ product }] }, steps = []
 * // adds: tags (list -> tag), items[].product (single -> product)
 */
const collectSlots = (
  node: SchemaNode,
  steps: readonly SlotStep[],
  slots: RelationSlot[]
): void => {
  if (isEntitySchema(node)) {
    slots.push({ path: pathOf(steps), steps, kind: 'single', target: node });
    return;
  }

  if (isArraySchema(node)) {
    const [elementSchema] = node;

    if (elementSchema === undefined) {
      return;
    }

    if (isEntitySchema(elementSchema)) {
      slots.push({
        path: pathOf(steps),
        steps,
        kind: 'list',
        target: elementSchema
      });
      return;
    }

    collectSlots(elementSchema, [...steps, EACH_STEP], slots);
    return;
  }

  for (const field of stringKeysOf(node)) {
    const fieldSchema = node[field];

    if (nonNullable(fieldSchema)) {
      collectSlots(fieldSchema, [...steps, { field }], slots);
    }
  }
};

/**
 * The relation slots of one definition.
 *
 * 1. It reads the definition every time it is called and keeps nothing.
 *    `compileEntity` is the kept form, for the definition a schema has.
 * 2. It is for a definition that is not, or not yet, the definition of a
 *    schema: `define` uses it to look at the definition it is about to put
 *    in place.
 *
 * @param definition The definition of an entity schema.
 * @returns Its relation slots, in the order of the definition.
 *
 * @example
 * slotsOfDefinition({ author: user, comments: [comment] });
 * // [author (single -> user), comments (list -> comment)]
 */
export const slotsOfDefinition = (
  definition: EntityDefinition
): readonly RelationSlot[] => {
  const slots: RelationSlot[] = [];
  collectSlots(definition, [], slots);

  return slots;
};

/**
 * SlotChanges
 * -----------
 * How the relations of one definition differ from those of another, as the
 * paths of the slots concerned.
 *
 * 1. `added`: slots the second definition has and the first does not.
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
 * Compares the relations of two definitions.
 *
 * 1. Slots are matched by their path.
 * 2. Two slots with the same path are the same relation when they have the
 *    same kind and lead to the same schema object.
 * 3. The order of the fields does not matter.
 *
 * @param before The definition a schema has.
 * @param after The definition it would get.
 * @returns What differs. Three empty lists mean the same relations.
 *
 * @example
 * compareRelations({ author: user }, { author: user });
 * // { added: [], removed: [], changed: [] }
 * compareRelations({ author: user }, { author: user, comments: [comment] });
 * // { added: ['comments'], removed: [], changed: [] }
 */
export const compareRelations = (
  before: EntityDefinition,
  after: EntityDefinition
): SlotChanges => {
  const slotsBefore = new Map<string, RelationSlot>();
  for (const slot of slotsOfDefinition(before)) {
    slotsBefore.set(slot.path, slot);
  }

  const added: string[] = [];
  const changed: string[] = [];

  for (const slot of slotsOfDefinition(after)) {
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
 * The plans made so far, by the definition object they were made from.
 *
 * 1. A `define` puts a new definition object in place. It has no entry
 *    here, so the next `compileEntity` makes a new plan. A plan cannot
 *    outlive the definition it was made from.
 * 2. The table holds its keys weakly: a definition nobody uses any more is
 *    given up together with its plan.
 */
const plans = new WeakMap<EntityDefinition, EntityPlan>();

/**
 * The plan of one entity schema: its relations, worked out once per
 * definition.
 *
 * 1. The first call for a definition reads the definition and keeps the
 *    result. Every later call hands out that same plan.
 * 2. After a `define` the schema has another definition object, and the
 *    next call makes a plan from that one.
 * 3. Only the relations of this entity are in the plan. The entities they
 *    lead to have plans of their own, made when they are asked for.
 *
 * @param schema The entity schema.
 * @returns Its plan.
 *
 * @example
 * const plan = compileEntity(order);
 * plan.slots.map(slot => slot.path);
 * // ['customer', 'tags', 'meta.editors', 'items[].product']
 * compileEntity(order) === plan; // true, until a define on `order`
 */
export const compileEntity = (schema: EntitySchemaNode): EntityPlan => {
  const { definition } = schema;
  const known = plans.get(definition);

  if (known !== undefined) {
    return known;
  }

  const plan: EntityPlan = {
    schema,
    definition,
    slots: slotsOfDefinition(definition)
  };
  plans.set(definition, plan);

  return plan;
};

/**
 * What `compileSchema` remembers of one walk over the roots.
 *
 * 1. `schemas` is the answer: bucket name to entity schema.
 * 2. `plans` is the plan of every entity schema the walk met. It is what
 *    tells that the walk is out of date: a schema whose definition is no
 *    longer the one its plan was made from had a `define` since.
 */
type BucketIndex = {
  schemas: ReadonlyMap<string, EntitySchemaNode>;
  plans: readonly EntityPlan[];
};

/**
 * Walks from the roots to every entity schema that can be reached, and
 * notes each bucket.
 *
 * 1. A root can be any schema node: an entity, a list, a plain object.
 * 2. From an entity schema the walk goes on to the targets of its slots.
 *    Schemas that point at each other are visited once.
 * 3. Of two entity schemas with the same bucket name, the one met first is
 *    kept. Roots are gone through in the order given, and each level
 *    before the next.
 *
 * @param roots The root schemas.
 * @returns The buckets, and the plans the walk read.
 *
 * @example
 * indexBuckets([[post]]);
 * // schemas: posts -> post, users -> user, comments -> comment
 */
const indexBuckets = (roots: readonly SchemaNode[]): BucketIndex => {
  const rootSlots: RelationSlot[] = [];
  for (const root of roots) {
    collectSlots(root, [], rootSlots);
  }

  const schemas = new Map<string, EntitySchemaNode>();
  const visited = new Set<EntitySchemaNode>();
  const readPlans: EntityPlan[] = [];
  // The entity schemas still to visit. It grows while it is gone through.
  const queue = rootSlots.map(slot => slot.target);

  for (const schema of queue) {
    if (visited.has(schema)) {
      continue;
    }
    visited.add(schema);

    if (!schemas.has(schema.key)) {
      schemas.set(schema.key, schema);
    }

    const plan = compileEntity(schema);
    readPlans.push(plan);

    for (const slot of plan.slots) {
      queue.push(slot.target);
    }
  }

  return { schemas, plans: readPlans };
};

/**
 * Says whether a `define` happened on one of the schemas of an index since
 * the index was made.
 *
 * @param index The index.
 * @returns `true` when at least one schema has another definition object
 *   than the one its plan was made from.
 *
 * @example
 * const index = indexBuckets([user]);
 * isOutOfDate(index);                        // false
 * user.define(self => ({ friends: [self] }));
 * isOutOfDate(index);                        // true
 */
const isOutOfDate = (index: BucketIndex): boolean =>
  index.plans.some(plan => plan.schema.definition !== plan.definition);

/**
 * The plans of every bucket reachable from the roots, by bucket name.
 *
 * 1. The roots are walked once, and the buckets are kept.
 * 2. Before every answer it is checked whether a `define` happened on a
 *    schema of that walk: one comparison per entity schema. If so, the
 *    roots are walked again, because a `define` can change a plan and can
 *    make a new bucket reachable.
 * 3. The plan handed out is the one `compileEntity` gives for the schema
 *    of that bucket.
 *
 * @param roots The root schemas, for example the schema an adapter is bound
 *   to.
 * @returns The plans by bucket name.
 *
 * @example
 * const plan = compileSchema([[post]]);
 * plan.entity('posts')?.slots.map(slot => slot.path); // ['author', 'comments']
 * plan.entity('drafts');                              // undefined
 */
export const compileSchema = (roots: readonly SchemaNode[]): SchemaPlan => {
  let index = indexBuckets(roots);

  return {
    entity(bucketKey) {
      if (isOutOfDate(index)) {
        index = indexBuckets(roots);
      }

      const schema = index.schemas.get(bucketKey);

      return schema === undefined ? undefined : compileEntity(schema);
    }
  };
};
