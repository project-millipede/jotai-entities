import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  NormalizedData,
  SchemaNode
} from './types';

import { isFreeOfEntities } from './conformance';
import { walkEntity, walkFields } from './entity-walk';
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
   * 1. It is called in one place, at the end of `follow`, for every value
   *    `follow` hands back. So every place a walk fills is looked at: a
   *    relation of an entity or of a plain object, an element of a list
   *    that is gone through, and the result.
   * 2. `follow` works the value out first and looks at it last. The look
   *    does not rely on how the value was worked out, so a walk that
   *    leaves an entity where an id belongs is noticed.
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
   * 1. `single`: one entity. The shared entity step takes it apart and
   *    gives its id.
   * 2. `list`: a list of entities (`followList`).
   * 3. `each`: a list that is gone through element by element
   *    (`followEach`).
   * 4. `fields`: a plain object (`followFields`).
   * 5. A value that is not an object is left as it is, whatever the node
   *    says: an id that is already an id, `null`, a number.
   * 6. THE LOOK: whatever comes out is looked at before it is handed back
   *    (`checkPlace`). Every value this walk puts into a place leaves
   *    through this function, so no caller has to remember to look.
   *
   * @param input The value at the place of the node.
   * @param node The plan node of that place.
   * @returns What is put in place of the value.
   *
   * @example
   * type User = { id: string; name: string };
   *
   * const user = schema<User>().entity('users');
   *
   * const walk = new Normalizer();
   *
   * walk.follow({ id: 'u1', name: 'Ada' }, prepareRoot(user));
   * // 'u1': the entity is stored, its id stands in its place
   * walk.follow('u1', prepareRoot(user));
   * // 'u1': an id that is already an id is left as it is
   * walk.sound;
   * // true: no entity is left where an id belongs
   */
  follow(input: unknown, node: PlanNode): unknown {
    // RECURSION ENDS: a value that is not an object (a string, a number,
    // `null`, an id that is already an id) has nothing inside to walk
    // into. It is handed back as it is.
    let value: unknown = input;

    if (isRecord(input)) {
      switch (node.kind) {
        case 'single':
          // RECURSION: an entity. The shared entity step, with
          // `openEntity` and `closeEntity` of this class. It goes into
          // the relations through `follow` again.
          value = walkEntity(this, input, node.target);
          break;

        case 'list':
          value = this.followList(input, node.target);
          break;

        case 'each':
          value = this.followEach(input, node.element);
          break;

        case 'fields':
          value = this.followFields(input, node.fields);
          break;
      }
    }

    // THE LOOK: every value this walk puts into a place leaves through
    // here.
    this.checkPlace(value, node);

    return value;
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
   * 2. A field is walked when the object has it, and no key is added or
   *    removed. It is the rule of the entity step, and the same function
   *    (`walkFields`).
   *
   * @param input The plain object.
   * @param fields The fields the schema names, each with its plan node.
   * @returns The copy, with the entities in those fields replaced by ids.
   *
   * @example
   * type User = { id: string; name: string };
   * type Meta = { text: string; editors: User[] };
   *
   * const user = schema<User>().entity('users');
   *
   * // A plain object: it has no id and no bucket of its own.
   * const meta: Meta = {
   *   text: 'checked',
   *   editors: [{ id: 'u2', name: 'Bob' }]
   * };
   *
   * const { result } = normalize(meta, { editors: [user] });
   * // result: { text: 'checked', editors: ['u2'] }
   * // `meta` still holds the entity: the result is a copy
   */
  followFields(
    input: EntityFields,
    fields: readonly PlanField[]
  ): EntityFields {
    const result: EntityFields = { ...input };

    // RECURSION: every field the schema names and the object has.
    walkFields(this, result, fields);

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
  const root = prepareRoot(schema);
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
 * normalizeFrom({ id: 'u1', name: 'Ada' }, { kind: 'single', target: user });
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

  return {
    output: { entities: visitor.entities, result },
    sound: visitor.sound
  };
}
