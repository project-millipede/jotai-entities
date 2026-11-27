import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  NormalizedData,
  SchemaNode
} from './types';

import { walkEntity } from './entity-walk';
import type { EntityWalk, OpenedEntity } from './entity-walk';
import { prepareRoot } from './schema-plan';
import type { PlanField, PlanNode } from './schema-plan';
import type { NormalizeVisits } from './visit-cache';
import { mergeEntityRecord } from '../merge-v2';
import { isRecord } from '../utils/guards';

/**
 * Merges a later copy of an entity into the one already stored under its id.
 *
 * 1. Later wins: a field the later copy holds replaces the stored value. A
 *    list of ids is replaced as a whole, not joined with the stored list.
 * 2. A field the later copy leaves out, or holds as `undefined`, is kept.
 * 3. Plain nested objects are merged field by field, by the same rule.
 * 4. The rule is fixed: no option and no process-wide setting changes it.
 *    The graph adapter applies the same merge when an entity arrives again
 *    through `ingest` or `crud`, so all three ways in agree.
 *
 * @param existing - The entity stored so far.
 * @param incoming - The later copy.
 * @returns The merged entity; `existing` itself when the later copy changes
 *   nothing.
 *
 * @example
 * mergeLaterCopy(
 *   { id: 'c1', body: 'first', votes: ['v1'] },
 *   { id: 'c1', votes: ['v2'] }
 * );
 * // => { id: 'c1', body: 'first', votes: ['v2'] }
 */
function mergeLaterCopy(
  existing: EntityFields,
  incoming: EntityFields
): EntityFields {
  return mergeEntityRecord(existing, incoming);
}

// ============================================================================
// NORMALIZER CLASS (Strictly Typed, Non-Generic)
// ============================================================================

/**
 * By keeping this class non-generic, we completely avoid TypeScript's "Excessive stack depth"
 * compiler crashes. The class only needs to know it operates on a valid `Entities` dictionary.
 *
 * Typing convention used by every method of the walk:
 * - What a place in the input is declared to be comes as a plan node
 *   (`PlanNode`). Its `kind` is known and is not worked out here. No
 *   method of the walk takes a schema node.
 * - `input` and the returned value are `unknown`. They are the caller's data,
 *   in whatever shape it has, and are narrowed with guards before use.
 *
 * THE RECURSION:
 * The walk is recursive. Lists and plain objects are walked here; the
 * step for an entity is shared with the other walk (`walkEntity` in
 * `entity-walk.ts`):
 *
 *   follow ──► followEach   ──► follow
 *   follow ──► followFields ──► follow
 *   follow ──► followList   ──► walkEntity
 *   follow ──► walkEntity   ──► follow
 *
 * Every step deeper is a call of `follow` or of `walkEntity`, marked
 * `RECURSION`.
 *
 * WHERE IT ENDS. Every exit is marked in the code:
 *
 * 1. `RECURSION ENDS ON A CYCLE` The one exit that does not wait for the
 *    input to run out. It is in `walkEntity`: the visit is found in the
 *    memory. Only this stops input that points at itself.
 * 2. `RECURSION ENDS` The input runs out on this branch: a value that is
 *    not an object or id, an entity without relations, a relation that is
 *    not there.
 * 3. Nothing ends the walk by depth. A chain of a few thousand entities,
 *    each nested in the one before, exhausts the call stack.
 *
 * What this class adds to the shared step is in `openEntity` and
 * `closeEntity`.
 */
export class Normalizer implements EntityWalk<object, EntityId> {
  // Strictly typed to the base runtime dictionary shape
  entities: Entities = {};

  /**
   * The input objects this call has already taken apart, found by schema and
   * then by the object, with the id each was stored under.
   *
   * 1. An object is remembered before its relations are walked. A relation
   *    that leads back to the same object gets its id and the walk ends.
   * 2. Another object with the same id is not in here, so it is walked and
   *    merged.
   *
   * See `NormalizeVisits`.
   */
  cache: NormalizeVisits = new Map();

  /**
   * Stores an entity in the bucket named by the schema's key.
   */
  addEntity(schema: EntitySchemaNode, id: EntityId, processedEntity: object) {
    const bucket = (this.entities[schema.key] ??= {});
    bucket[id] = processedEntity;
  }

  /**
   * Opens an entity of the input: reads its id and makes the copy whose
   * relations the walk replaces by ids.
   *
   * 1. An object without an `id` is not an entity. The branch ends and
   *    nothing is stored.
   * 2. The copy is new, so that the input is not written to. It carries the
   *    checked id.
   * 3. What is remembered for the object is its id.
   *
   * @param input The entity as it appears in the input.
   * @param schema The entity schema it was reached through.
   * @returns The copy and the id, or `undefined` for an object without an
   *   `id`.
   *
   * @example
   * openEntity({ id: 'c1', body: 'First' }, commentSchema);
   * // { copy: { id: 'c1', body: 'First' }, remembered: 'c1' }
   * openEntity({ body: 'no id' }, commentSchema);
   * // undefined
   */
  openEntity(
    input: object,
    schema: EntitySchemaNode
  ): OpenedEntity<EntityId> | undefined {
    const id = schema.getId(input);

    // RECURSION ENDS: an object without an `id` is not an entity.
    if (id === undefined) {
      return undefined;
    }

    return { copy: { ...input, id }, remembered: id };
  }

  /**
   * Closes an entity: puts it into its bucket, now that its relations hold
   * ids.
   *
   * 1. When the bucket already holds an entity with this id, the two are
   *    merged and the later copy wins (`mergeLaterCopy`).
   * 2. Otherwise the entity is stored as it is.
   *
   * @param processedEntity The copy, its relations replaced by ids.
   * @param id The id the entity is stored under.
   * @param schema The entity schema; its key names the bucket.
   *
   * @example
   * // stored: comments.c1 = { id: 'c1', body: 'First', votes: ['v1'] }
   * closeEntity({ id: 'c1', votes: ['v2'] }, 'c1', commentSchema);
   * // stored: comments.c1 = { id: 'c1', body: 'First', votes: ['v2'] }
   */
  closeEntity(
    processedEntity: EntityFields,
    id: EntityId,
    schema: EntitySchemaNode
  ): void {
    const existing = this.entities[schema.key]?.[id];

    // Stored entities are always objects; the guard narrows the bucket's
    // `object` to the field record the merge engine works on.
    const entity = isRecord(existing)
      ? mergeLaterCopy(existing, processedEntity)
      : processedEntity;

    this.addEntity(schema, id, entity);
  }

  /**
   * Follows one plan node into the value at that place. The kind of the
   * node says what the value is declared to be.
   *
   * 1. `single`: one entity. The shared entity step takes it apart and
   *    gives its id.
   * 2. `list`: a list of entities (`followList`).
   * 3. `each`: a list that is gone through element by element
   *    (`followEach`).
   * 4. `fields`: a plain object (`followFields`).
   * 5. A value that is not an object is left as it is, whatever the node
   *    says: an id that is already an id, `null`, a number.
   *
   * @param input The value at the place of the node.
   * @param node The plan node of that place.
   * @returns What is put in place of the value.
   *
   * @example
   * follow({ id: 'u1', name: 'Ada' }, { kind: 'single', target: user });
   * // 'u1'
   * follow('u1', { kind: 'single', target: user });
   * // 'u1'
   * follow([{ id: 't1' }, 't2'], { kind: 'list', target: tag });
   * // ['t1', 't2']
   */
  follow(input: unknown, node: PlanNode): unknown {
    // RECURSION ENDS: a value that is not an object (a string, a number,
    // `null`, an id that is already an id) has nothing inside to walk into.
    if (!isRecord(input)) {
      return input;
    }

    switch (node.kind) {
      case 'single':
        // RECURSION: an entity. The shared entity step, with `openEntity`
        // and `closeEntity` of this class. It goes into the relations
        // through `follow` again.
        return walkEntity(this, input, node.target);

      case 'list':
        return this.followList(input, node.target);

      case 'each':
        return this.followEach(input, node.element);

      case 'fields':
        return this.followFields(input, node.fields);
    }
  }

  /**
   * A list of entities: replaces every entity by its id.
   *
   * 1. `input` may be an array or a keyed collection. Either way its
   *    values are gone through, and an array comes back.
   * 2. An element that is not an object is left as it is: an id that is
   *    already an id.
   *
   * @param input The list, or the keyed collection.
   * @param target The schema of the entities in it.
   * @returns The ids, in the order of the values.
   *
   * @example
   * followList([{ id: 't1' }, 't2'], tag);
   * // ['t1', 't2']
   * followList({ first: { id: 't1' }, second: { id: 't2' } }, tag);
   * // ['t1', 't2']
   */
  followList(input: EntityFields, target: EntitySchemaNode): unknown[] {
    // RECURSION: every entity of the list.
    return Object.values(input).map(value =>
      isRecord(value) ? walkEntity(this, value, target) : value
    );
  }

  /**
   * A list that is gone through element by element: follows the plan into
   * every element.
   *
   * 1. `input` may be an array or a keyed collection. Either way its
   *    values are gone through, and an array comes back.
   * 2. A list declared without an element (`[]`) has nothing to follow:
   *    its values come back as they are.
   *
   * @param input The list, or the keyed collection.
   * @param element The plan node of the elements; `undefined` for a list
   *   declared without an element.
   * @returns The values, each with its entities replaced by ids.
   *
   * @example
   * // items: [{ product }]
   * followEach([{ quantity: 2, product: { id: 'p1' } }], fieldsOfItem);
   * // [{ quantity: 2, product: 'p1' }]
   */
  followEach(input: EntityFields, element: PlanNode | undefined): unknown[] {
    const values = Object.values(input);

    // RECURSION ENDS: `[]` declares no element schema, so there is
    // nothing to walk into.
    if (element === undefined) {
      return values;
    }

    // RECURSION: every element of the list.
    return values.map(value => this.follow(value, element));
  }

  /**
   * A plain object: follows the plan into every field the schema names.
   *
   * 1. The object that comes back is a copy. The input is not written to.
   * 2. A field whose value comes back as `undefined` is removed from the
   *    copy: a relation that is not there, or an object without an `id`.
   *
   * @param input The plain object.
   * @param fields The fields the schema names, each with its plan node.
   * @returns The copy, with the entities in those fields replaced by ids.
   *
   * @example
   * // meta: { editors: [user], reviewer: user }
   * followFields(
   *   {
   *     text: 'checked',
   *     editors: [{ id: 'u2' }],
   *     reviewer: { name: 'No id' }
   *   },
   *   fieldsOfMeta
   * );
   * // { text: 'checked', editors: ['u2'] }
   */
  followFields(
    input: EntityFields,
    fields: readonly PlanField[]
  ): EntityFields {
    const result: EntityFields = { ...input };

    for (const { field, node } of fields) {
      // RECURSION: every field the schema names.
      const value = this.follow(input[field], node);

      if (value === undefined) {
        delete result[field];
      } else {
        result[field] = value;
      }
    }

    return result;
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * What the traversal produces before the public signature gives it a precise
 * type: buckets of entities plus the normalized form of the input.
 */
type NormalizedOutput = {
  entities: Entities;
  result: unknown;
};

/**
 * The public normalize function remains fully generic to provide perfect
 * autocomplete and strict type-safety for the developer using your library.
 *
 * THE BOUNDARY:
 * `NormalizedData<I, S>` is computed from the schema's type, while the
 * traversal below works on runtime values. No expression can prove that the
 * two agree for every `I` and `S`, so the function is declared twice: the
 * overload is what callers see, the implementation signature is what the body
 * is checked against. This is the one place where the normalizer's types are
 * asserted instead of derived, and it stops the compiler from trying to
 * calculate the recursive depth of `S` (`ts(2321)` / `ts(2589)`).
 */
export function normalize<I extends object, S extends SchemaNode>(
  input: I,
  schema: S
): NormalizedData<I, S>;
export function normalize(input: object, schema: SchemaNode): NormalizedOutput {
  // The root is prepared at its first use and found again afterwards:
  // nothing is compiled from the second call on.
  return normalizeFrom(input, prepareRoot(schema));
}

/**
 * Runs one walk over an input, from a compiled root.
 *
 * 1. Every call has a walk of its own: its own buckets and its own memory
 *    of visits.
 * 2. An input that is not an object is refused.
 *
 * @param input The input to take apart.
 * @param root The plan node of the root schema.
 * @returns The buckets of entities and the normalized form of the input.
 *
 * @example
 * normalizeFrom({ id: 'u1', name: 'Ada' }, { kind: 'single', target: user });
 * // { result: 'u1', entities: { users: { u1: { id: 'u1', name: 'Ada' } } } }
 */
function normalizeFrom(input: object, root: PlanNode): NormalizedOutput {
  if (!input || typeof input !== 'object') {
    throw new Error(
      `Unexpected input given to normalize. Expected type to be "object", found "${
        input === null ? 'null' : typeof input
      }".`
    );
  }

  const visitor = new Normalizer();
  const result = visitor.follow(input, root);

  return {
    entities: visitor.entities,
    result
  };
}
