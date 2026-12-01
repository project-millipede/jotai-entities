import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  ExtractInputType,
  NormalizedEntities,
  NormalizedResult,
  SchemaNode
} from './types';

import { isFreeOfIds } from './conformance';
import { walkEntity } from './entity-walk';
import type { EntityWalk, OpenedEntity } from './entity-walk';
import { PlanKind, prepareSchemasOf } from './schema-plan';
import type { PlanField, PlanNode } from './schema-plan';
import { isEntityId } from './utils';
import type { DenormalizeVisits } from './visit-cache';
import { isArray, isRecord } from '../utils/guards';

// ============================================================================
// DENORMALIZER CLASS (Strictly Typed, Non-Generic)
// ============================================================================

/**
 * By NOT making this class generic, we completely avoid TypeScript's "Excessive stack depth"
 * compiler crashes. The class only needs to know it operates on a valid `Entities` dictionary.
 *
 * Typing convention, same as `Normalizer`: what a place in the data is
 * declared to be comes as a plan node (`PlanNode`), and no method of the
 * walk takes a schema node; `input` and the returned value are the caller's
 * data and therefore `unknown`.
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
 *    data to run out. It is in `walkEntity`: the visit is found in the
 *    memory. Only this stops data that points at itself.
 * 2. `RECURSION ENDS` The data runs out on this branch: a value that is
 *    not an object or id, an entity without relations, a relation that is
 *    not there.
 * 3. Nothing ends the walk by depth. A chain of a few thousand entities,
 *    each pointing at the next, exhausts the call stack.
 *
 * What this class adds to the shared step is in `openEntity` and
 * `closeEntity`.
 */
export class Denormalizer implements EntityWalk<EntityId, EntityFields> {
  /**
   * The copies this call has started to build, found by schema and then by
   * id.
   *
   * 1. A copy is remembered before its relations are filled in. A relation
   *    that leads back to the same entity gets that copy and the walk ends.
   * 2. An entity used in two places comes back as one object.
   *
   * See `DenormalizeVisits`.
   */
  cache: DenormalizeVisits = new Map();

  // Strictly typed to the base dictionary shape.
  public entities: Entities;

  constructor(entities: Entities) {
    if (!entities) {
      throw new Error('Entities must be provided.');
    }
    this.entities = entities;
  }

  /**
   * Retrieves an entity from the normalized database.
   */
  getEntity(input: EntityId, schema: EntitySchemaNode): object | undefined {
    return this.entities[schema.key]?.[input];
  }

  /**
   * Opens a stored entity: fetches it and makes the copy whose relation
   * fields the walk turns back into entities.
   *
   * 1. An entity that is not stored is replaced by the schema's `fallback`.
   *    Without a fallback the branch ends, and `undefined` stands in for
   *    the entity.
   * 2. The copy is new, so that the stored entity is not written to.
   * 3. What is remembered for the id is the copy itself. A relation that
   *    leads back to this entity gets that same object.
   *
   * @param id The id of the entity.
   * @param schema The entity schema it was reached through.
   * @returns The copy, or `undefined` when nothing is stored.
   *
   * @example
   * // stored: comments.c1 = { id: 'c1', body: 'First', author: 'u1' }
   * openEntity('c1', commentSchema);
   * // { copy: sameObject, remembered: sameObject }
   * //   with sameObject = { id: 'c1', body: 'First', author: 'u1' }
   * openEntity('missing', commentSchema);
   * // undefined
   */
  openEntity(
    id: EntityId,
    schema: EntitySchemaNode
  ): OpenedEntity<EntityFields> | undefined {
    const stored = this.getEntity(id, schema);
    const entity = stored === undefined ? schema.fallback(id) : stored;

    // RECURSION ENDS: the entity is not stored and the schema has no
    // fallback.
    if (!isRecord(entity)) {
      return undefined;
    }

    const entityCopy: EntityFields = { ...entity };

    return { copy: entityCopy, remembered: entityCopy };
  }

  /**
   * Closes an entity. Nothing is left to do: the copy, with its relations
   * turned back into entities, is the result.
   *
   * It exists because every walk closes its entities (`EntityWalk`);
   * `normalize` stores the entity at this point.
   *
   * @example
   * closeEntity(); // no effect
   */
  closeEntity(): void {}

  /**
   * Whether every place this walk filled holds what the plan says.
   *
   * 1. It starts as `true` and is set to `false` by `checkPlace`, never
   *    back.
   * 2. `denormalize` hands its result on only while it is `true`.
   */
  sound = true;

  /**
   * Looks at a value in the moment the walk puts it into its place.
   *
   * 1. It is called where a value is put in: by the shared entity step, by
   *    the step for a plain object, by the step for a list that is gone
   *    through, and once for the result.
   * 2. `follow` works the value out; this looks at what came back. The two
   *    are separate, so a `follow` that leaves an id where an entity belongs
   *    is noticed.
   *
   * @param value - What the walk is about to leave at the place.
   * @param node - What the plan says about the place.
   */
  checkPlace(value: unknown, node: PlanNode): void {
    if (!isFreeOfIds(value, node)) {
      this.sound = false;
    }
  }

  /**
   * Follows one plan node into the value at that place. The kind of the
   * node says what the value is declared to be.
   *
   * 1. `entity`: the id of one entity. The shared entity step fetches the
   *    entity and puts its relations back.
   * 2. `entityList`: a list of ids (`followEntityList`).
   * 3. `plainList`: a list that is gone through element by element
   *    (`followPlainList`).
   * 4. `plainObject`: a plain object (`followPlainObject`).
   *
   * @param input The value at the place of the node.
   * @param node The plan node of that place.
   * @returns What is put in place of the value.
   *
   * @example
   * // stored: users.u1 = { id: 'u1', name: 'Ada' }
   * follow('u1', { kind: 'entity', target: user });
   * // { id: 'u1', name: 'Ada' }
   * follow(null, { kind: 'entity', target: user });
   * // null
   * follow(['u1', 'gone'], { kind: 'entityList', target: user });
   * // [{ id: 'u1', name: 'Ada' }, undefined]
   */
  follow(input: unknown, node: PlanNode): unknown {
    switch (node.kind) {
      case PlanKind.ENTITY:
        // RECURSION ENDS: the plan says "entity" but the value is not an
        // id.
        if (!isEntityId(input)) {
          return input;
        }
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
   * A list of ids: replaces every id by its entity.
   *
   * 1. A value that is not a list is left as it is.
   * 2. An element that is not an id is left as it is.
   * 3. An id that is not stored gives `undefined` at its place.
   *
   * @param input The value declared to be a list of ids.
   * @param target The schema of the entities.
   * @returns The entities, in the order of the ids.
   *
   * @example
   * // stored: tags.t1 = { id: 't1' }
   * followEntityList(['t1', 'gone'], tag);
   * // [{ id: 't1' }, undefined]
   * followEntityList(null, tag);
   * // null
   */
  followEntityList(input: unknown, target: EntitySchemaNode): unknown {
    // RECURSION ENDS: not a list.
    if (!isArray(input)) {
      return input;
    }

    // RECURSION: every id of the list.
    return input.map(value =>
      isEntityId(value) ? walkEntity(this, value, target) : value
    );
  }

  /**
   * A list that is gone through element by element: follows the plan into
   * every element.
   *
   * @param input The value declared to be a list.
   * @param element The plan node of the elements; `undefined` for a list
   *   declared without an element.
   * @returns The elements, each with its ids replaced by entities.
   *
   * @example
   * // items: [{ product }], stored: products.p1 = { id: 'p1' }
   * followPlainList([{ quantity: 2, product: 'p1' }], fieldsOfItem);
   * // [{ quantity: 2, product: { id: 'p1' } }]
   */
  followPlainList(input: unknown, element: PlanNode | undefined): unknown {
    // RECURSION ENDS: not a list, or `[]` declares no element schema, so
    // there is nothing to walk into.
    if (!isArray(input) || element === undefined) {
      return input;
    }

    // RECURSION: every element of the list.
    return input.map(value => {
      const followed = this.follow(value, element);
      this.checkPlace(followed, element);

      return followed;
    });
  }

  /**
   * A plain object: follows the plan into every field the schema names.
   *
   * 1. A value that is not an object is left as it is.
   * 2. The object that comes back is a copy. The stored data is not
   *    written to.
   *
   * @param input The value declared to be a plain object.
   * @param fields The fields the schema names, each with its plan node.
   * @returns The copy, with the ids in those fields replaced by entities.
   *
   * @example
   * // meta: { editors: [user] }, stored: users.u2 = { id: 'u2' }
   * followPlainObject({ text: 'checked', editors: ['u2'] }, fieldsOfMeta);
   * // { text: 'checked', editors: [{ id: 'u2' }] }
   */
  followPlainObject(input: unknown, fields: readonly PlanField[]): unknown {
    // RECURSION ENDS: a value that is not an object has nothing inside to
    // walk into.
    if (!isRecord(input)) {
      return input;
    }

    const result: EntityFields = { ...input };

    for (const { field, node } of fields) {
      // RECURSION ENDS for a field that is `null` or missing: it is left
      // as it is.
      if (result[field] != null) {
        // RECURSION: every field the schema names.
        result[field] = this.follow(result[field], node);
        this.checkPlace(result[field], node);
      }
    }

    return result;
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Whether what the walk handed back is the data the caller is promised.
 *
 * 1. `ExtractInputType<S>` is worked out from the type of the schema. The
 *    walk works on run-time values, so the compiler cannot see that the two
 *    agree.
 * 2. What can be seen at run time is checked: the walk looks at every
 *    value in the moment it puts it into its place (`checkPlace`), and
 *    says whether no id was left where the plan says an entity stands.
 * 3. The compiler takes this guard at its word. The word is backed by that
 *    check, on every call.
 *
 * @param output - What the walk handed back.
 * @param sound - Whether every place the walk filled held what the plan
 *   says.
 * @returns Whether the output is what the plan says.
 */
const isDenormalizedData = <S extends SchemaNode>(
  output: unknown,
  sound: boolean
): output is ExtractInputType<S> => sound;

/**
 * Denormalizes a result along a schema: every id is exchanged for its
 * entity, read from the buckets.
 *
 * 1. The caller gets the type worked out from the schema.
 * 2. The function has one signature. What the walk hands back is given the
 *    caller's type by a check the walk makes as it goes
 *    (`isDenormalizedData`), not by an overload and not by a cast.
 * 3. `entities` is handed to the walk as it is: `NormalizedEntities` states
 *    that it is `Entities`.
 *
 * @param input - The result of `normalize`: an id, a list of ids, or a
 *   plain object that holds them.
 * @param schema - The schema that describes it.
 * @param entities - The buckets to read from.
 * @returns The nested data, typed from the schema.
 * @throws {TypeError} When the walk handed back data its plan does not
 *   describe.
 *
 * @example
 * const back = denormalize('p1', post, entities);
 * // back.author.name => 'Ada'
 */
export function denormalize<S extends SchemaNode>(
  input: NormalizedResult<ExtractInputType<S>, S>,
  schema: S,
  entities: NormalizedEntities<S>
): ExtractInputType<S> {
  // The root is prepared at its first use and found again afterwards:
  // nothing is compiled from the second call on.
  const root = prepareSchemasOf(schema);
  const walked = denormalizeFrom(input, root, entities);
  const output: unknown = walked.output;

  if (!isDenormalizedData<S>(output, walked.sound)) {
    throw new TypeError(
      'denormalize: the walk handed back data that its plan does not describe.'
    );
  }

  return output;
}

/**
 * Runs one walk over a result, from a compiled root.
 *
 * 1. Every call has a walk of its own: its own memory of visits.
 * 2. The result is looked at like every other place the walk fills.
 *
 * @param input The result to read: an id, a list of ids, or a plain
 *   object that holds them.
 * @param root The plan node of the root schema.
 * @param entities The buckets to read from.
 * @returns The nested data, and whether every place the walk filled held
 *   what the plan says.
 *
 * @example
 * denormalizeFrom('u1', { kind: 'entity', target: user }, entities);
 * // { output: { id: 'u1', name: 'Ada' }, sound: true }
 */
export function denormalizeFrom(
  input: unknown,
  root: PlanNode,
  entities: Entities
): { output: unknown; sound: boolean } {
  const walker = new Denormalizer(entities);
  const output: unknown = walker.follow(input, root);
  walker.checkPlace(output, root);

  return { output, sound: walker.sound };
}
