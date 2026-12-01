import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  NormalizedData,
  SchemaNode
} from './types';

import { isFreeOfEntities } from './conformance';
import { walkEntity } from './entity-walk';
import type { EntityWalk, OpenedEntity } from './entity-walk';
import { PlanKind, prepareSchemasOf } from './schema-plan';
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
 *   follow ──► followPlainList   ──► follow
 *   follow ──► followPlainObject ──► follow
 *   follow ──► followEntityList   ──► walkEntity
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
   * Whether every place this walk filled holds what the plan says.
   *
   * 1. It starts as `true` and is set to `false` by `checkPlace`, never
   *    back.
   * 2. `normalize` hands its result on only while it is `true`.
   */
  sound = true;

  /**
   * Looks at a value in the moment the walk puts it into its place.
   *
   * 1. It is called where a value is put in: by the shared entity step, by
   *    the step for a plain object, by the step for a list that is gone
   *    through, and once for the result.
   * 2. `follow` works the value out; this looks at what came back. The two
   *    are separate, so a `follow` that leaves an entity where an id belongs
   *    is noticed.
   *
   * @param value - What the walk is about to leave at the place.
   * @param node - What the plan says about the place.
   */
  checkPlace(value: unknown, node: PlanNode): void {
    if (!isFreeOfEntities(value, node)) {
      this.sound = false;
    }
  }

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
   * 1. An entity has an id. An object without one is refused: the schema
   *    says an entity belongs here, so the object is one.
   * 2. The copy is new, so that the input is not written to. It carries the
   *    checked id.
   * 3. What is remembered for the object is its id.
   *
   * @param input The entity as it appears in the input.
   * @param schema The entity schema it was reached through.
   * @returns The copy and the id.
   * @throws {TypeError} When the object has no id, or one that is not a
   *   non-empty string.
   *
   * @example
   * openEntity({ id: 'c1', body: 'First' }, commentSchema);
   * // { copy: { id: 'c1', body: 'First' }, remembered: 'c1' }
   * openEntity({ body: 'no id' }, commentSchema);
   * // TypeError: Entity "comments": the id must be a string, got undefined.
   */
  openEntity(input: object, schema: EntitySchemaNode): OpenedEntity<EntityId> {
    const id = schema.getId(input);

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
   * 1. `entity`: one entity. The shared entity step takes it apart and
   *    gives its id.
   * 2. `entityList`: a list of entities (`followEntityList`).
   * 3. `plainList`: a list that is gone through element by element
   *    (`followPlainList`).
   * 4. `plainObject`: a plain object (`followPlainObject`).
   * 5. A value that is not an object is left as it is, whatever the node
   *    says: an id that is already an id, `null`, a number.
   *
   * @param input The value at the place of the node.
   * @param node The plan node of that place.
   * @returns What is put in place of the value.
   *
   * @example
   * follow({ id: 'u1', name: 'Ada' }, { kind: 'entity', target: user });
   * // 'u1'
   * follow('u1', { kind: 'entity', target: user });
   * // 'u1'
   * follow([{ id: 't1' }, 't2'], { kind: 'entityList', target: tag });
   * // ['t1', 't2']
   */
  follow(input: unknown, node: PlanNode): unknown {
    // RECURSION ENDS: a value that is not an object (a string, a number,
    // `null`, an id that is already an id) has nothing inside to walk into.
    if (!isRecord(input)) {
      return input;
    }

    switch (node.kind) {
      case PlanKind.ENTITY:
        // RECURSION: an entity. The shared entity step, with `openEntity`
        // and `closeEntity` of this class. It goes into the relations
        // through `follow` again.
        return walkEntity(this, input, node.target);

      case PlanKind.ENTITY_LIST:
        return this.followEntityList(input, node.target);

      case PlanKind.PLAIN_LIST:
        return this.followPlainList(input, node.element);

      case PlanKind.PLAIN_OBJECT:
        return this.followPlainObject(input, node.fields);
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
   * followEntityList([{ id: 't1' }, 't2'], tag);
   * // ['t1', 't2']
   * followEntityList({ first: { id: 't1' }, second: { id: 't2' } }, tag);
   * // ['t1', 't2']
   */
  followEntityList(input: EntityFields, target: EntitySchemaNode): unknown[] {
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
   * followPlainList([{ quantity: 2, product: { id: 'p1' } }], fieldsOfItem);
   * // [{ quantity: 2, product: 'p1' }]
   */
  followPlainList(
    input: EntityFields,
    element: PlanNode | undefined
  ): unknown[] {
    const values = Object.values(input);

    // RECURSION ENDS: `[]` declares no element schema, so there is
    // nothing to walk into.
    if (element === undefined) {
      return values;
    }

    // RECURSION: every element of the list.
    return values.map(value => {
      const followed = this.follow(value, element);
      this.checkPlace(followed, element);

      return followed;
    });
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
   * followPlainObject(
   *   {
   *     text: 'checked',
   *     editors: [{ id: 'u2' }],
   *     reviewer: { name: 'No id' }
   *   },
   *   fieldsOfMeta
   * );
   * // { text: 'checked', editors: ['u2'] }
   */
  followPlainObject(
    input: EntityFields,
    fields: readonly PlanField[]
  ): EntityFields {
    const result: EntityFields = { ...input };

    for (const { field, node } of fields) {
      // RECURSION: every field the schema names.
      const value = this.follow(input[field], node);
      this.checkPlace(value, node);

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
 * What one walk hands back: its output, and whether every place it filled
 * held what the plan says.
 */
type WalkedOutput = {
  output: NormalizedOutput;
  sound: boolean;
};

/**
 * Whether what the walk handed back is the data the caller is promised.
 *
 * 1. `NormalizedData<I, S>` is worked out from the type of the schema. The
 *    walk works on run-time values, so the compiler cannot see that the two
 *    agree.
 * 2. What can be seen at run time is checked: the walk looks at every
 *    value in the moment it puts it into its place (`checkPlace`), and
 *    says whether all of them held what the plan says.
 * 3. The compiler takes this guard at its word. The word is backed by that
 *    check, on every call.
 *
 * @param output - What the walk handed back.
 * @param sound - Whether every place the walk filled held what the plan
 *   says.
 * @returns Whether the output is what the plan says.
 */
const isNormalizedData = <I extends object, S extends SchemaNode>(
  output: unknown,
  sound: boolean
): output is NormalizedData<I, S> => sound;

/**
 * Normalizes an input along a schema: every entity is stored once, in the
 * bucket of its schema, and every relation holds an id.
 *
 * 1. The caller gets the type worked out from the schema.
 * 2. The function has one signature. What the walk hands back is given the
 *    caller's type by a check the walk makes as it goes
 *    (`isNormalizedData`), not by an overload and not by a cast.
 *
 * @param input - The nested data.
 * @param schema - The schema that describes it.
 * @returns The result and the buckets, typed from the schema.
 * @throws {TypeError} When the walk handed back data its plan does not
 *   describe.
 *
 * @example
 * const { result, entities } = normalize(
 *   { id: 'p1', title: 'Hello', author: { id: 'u1', name: 'Ada' } },
 *   post
 * );
 * // result                        => 'p1'
 * // entities.posts['p1']?.author  => 'u1'
 * // entities.users['u1']?.name    => 'Ada'
 */
export function normalize<I extends object, S extends SchemaNode>(
  input: I,
  schema: S
): NormalizedData<I, S> {
  // The root is prepared at its first use and found again afterwards:
  // nothing is compiled from the second call on.
  const root = prepareSchemasOf(schema);
  const walked = normalizeFrom(input, root);
  const output: unknown = walked.output;

  if (!isNormalizedData<I, S>(output, walked.sound)) {
    throw new TypeError(
      'normalize: the walk handed back data that its plan does not describe.'
    );
  }

  return output;
}

/**
 * Runs one walk over an input, from a compiled root.
 *
 * 1. Every call has a walk of its own: its own buckets and its own memory
 *    of visits.
 * 2. An input that is not an object is refused.
 *
 * 3. The result is looked at like every other place the walk fills.
 *
 * @param input The input to take apart.
 * @param root The plan node of the root schema.
 * @returns The buckets of entities and the normalized form of the input,
 *   and whether every place the walk filled held what the plan says.
 *
 * @example
 * normalizeFrom({ id: 'u1', name: 'Ada' }, { kind: 'entity', target: user });
 * // {
 * //   output: {
 * //     result: 'u1',
 * //     entities: { users: { u1: { id: 'u1', name: 'Ada' } } }
 * //   },
 * //   sound: true
 * // }
 */
export function normalizeFrom(input: unknown, root: PlanNode): WalkedOutput {
  if (!input || typeof input !== 'object') {
    throw new Error(
      `Unexpected input given to normalize. Expected type to be "object", found "${
        input === null ? 'null' : typeof input
      }".`
    );
  }

  const visitor = new Normalizer();
  const result = visitor.follow(input, root);
  visitor.checkPlace(result, root);

  return {
    output: { entities: visitor.entities, result },
    sound: visitor.sound
  };
}
