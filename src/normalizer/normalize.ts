import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  NormalizedData,
  ArraySchemaNode,
  SchemaNode,
  ObjectSchemaNode
} from './types';

import { walkEntity } from './entity-walk';
import type { EntityWalk, OpenedEntity } from './entity-walk';
import { isArraySchema, isEntitySchema, nonNullable } from './utils';
import type { NormalizeVisits } from './visit-cache';
import { mergeEntityRecord } from '../merge-v2';
import { isRecord } from '../utils/guards';
import { stringKeysOf } from '../utils/type-utils';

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
 * Typing convention used by every `visit*` method:
 * - `schema` is always a `SchemaNode`. Its structure is known, so it is narrowed
 *   with `isEntitySchema` / `isArraySchema` and never widened.
 * - `input` and the returned value are `unknown`. They are the caller's data,
 *   in whatever shape it has, and are narrowed with guards before use.
 *
 * THE RECURSION:
 * The walk is recursive. Lists and plain objects are walked here; the
 * step for an entity is shared with the other walk (`walkEntity` in
 * `entity-walk.ts`):
 *
 *   visit ──► visitArray  ──► visit
 *   visit ──► visitObject ──► visit
 *   visit ──► walkEntity  ──► visit
 *
 * Every step deeper is a call of `visit`, marked `RECURSION`.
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
   * Iterates through array values and normalizes them.
   *
   * `input` may be an array or a keyed collection; either way its values are
   * normalized with the list schema's element schema.
   */
  visitArray(input: EntityFields, schema: ArraySchemaNode): unknown[] {
    const values = Object.values(input);
    const elementSchema = schema[0];

    // RECURSION ENDS: `[]` declares no element schema, so there is
    // nothing to walk into.
    if (elementSchema === undefined) {
      return values;
    }

    // RECURSION: every element of the list.
    return values.map(value => this.visit(value, elementSchema));
  }

  /**
   * Iterates through an object's keys and normalizes its properties.
   */
  visitObject(input: EntityFields, schema: ObjectSchemaNode): EntityFields {
    const result: EntityFields = { ...input };

    for (const key of stringKeysOf(schema)) {
      const localSchema = schema[key];

      // nonNullable acts as a type guard to filter out undefined optional schemas
      if (nonNullable(localSchema)) {
        // RECURSION: every field the schema names.
        const value = this.visit(input[key], localSchema);

        if (value === undefined) {
          delete result[key];
        } else {
          result[key] = value;
        }
      }
    }

    return result;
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
   * The main routing method. Narrows the schema node to one of its three kinds.
   */
  visit(input: unknown, schema: SchemaNode): unknown {
    // RECURSION ENDS: a value that is not an object (a string, a number,
    // `null`, an id that is already an id) has nothing inside to walk into.
    if (!isRecord(input)) {
      return input;
    }

    // 1. Entity Match
    if (isEntitySchema(schema)) {
      // An entity: the shared entity step, with `openEntity` and
      // `closeEntity` of this class. It goes into the relations through
      // `visit` again.
      return walkEntity(this, input, schema);
    }

    // 2. Array Match
    if (isArraySchema(schema)) {
      return this.visitArray(input, schema);
    }

    // 3. Object Match
    return this.visitObject(input, schema);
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
  if (!input || typeof input !== 'object') {
    throw new Error(
      `Unexpected input given to normalize. Expected type to be "object", found "${
        input === null ? 'null' : typeof input
      }".`
    );
  }

  const visitor = new Normalizer();
  const result = visitor.visit(input, schema);

  return {
    entities: visitor.entities,
    result
  };
}
