import type {
  EntityFields,
  EntityId,
  Entities,
  EntitySchemaNode,
  ExtractInputType,
  NormalizedEntities,
  NormalizedResult,
  ArraySchemaNode,
  SchemaNode,
  ObjectSchemaNode
} from './types';

import { isArraySchema, isEntityId, isEntitySchema, nonNullable } from './utils';
import { readVisit, rememberVisit } from './visit-cache';
import type { DenormalizeVisits } from './visit-cache';
import { isArray, isRecord } from '../utils/guards';
import { stringKeysOf } from '../utils/type-utils';

// ============================================================================
// DENORMALIZER CLASS (Strictly Typed, Non-Generic)
// ============================================================================

/**
 * By NOT making this class generic, we completely avoid TypeScript's "Excessive stack depth"
 * compiler crashes. The class only needs to know it operates on a valid `Entities` dictionary.
 *
 * Typing convention, same as `Normalizer`: `schema` is always a `SchemaNode`
 * and is narrowed with guards; `input` and the returned value are the caller's
 * data and therefore `unknown`.
 *
 * THE RECURSION:
 * The walk is recursive. It runs through this class and through the entity
 * schema (`entity-v2.ts`):
 *
 *   visit ──► visitArray  ──► visit
 *   visit ──► visitObject ──► visit
 *   visit ──► visitEntity ──► schema.denormalize ──► visit
 *
 * WHERE IT ENDS. Every exit is marked in the code:
 *
 * 1. `RECURSION ENDS ON A CYCLE` The one exit that does not wait for the
 *    data to run out: `visitEntity` finds the visit in its memory and
 *    returns. Only this stops data that points at itself.
 * 2. `RECURSION ENDS` The data runs out on this branch: a value that is
 *    not an object or id, an entity without relations, a relation that is
 *    not there.
 * 3. Nothing ends the walk by depth. A chain of a few thousand entities,
 *    each pointing at the next, exhausts the call stack.
 *
 * The other marks: `RECURSION` goes one level deeper, `HAND-OFF` passes an
 * entity to its schema, `REMEMBER` writes a visit to the memory.
 */
export class Denormalizer {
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
   * Iterates through an array and recursively denormalizes its items.
   */
  visitArray(input: unknown, schema: ArraySchemaNode): unknown {
    const elementSchema = schema[0];

    // RECURSION ENDS: not a list, or `[]` declares no element schema, so
    // there is nothing to walk into.
    if (!isArray(input) || elementSchema === undefined) {
      return input;
    }

    // RECURSION: every element of the list.
    return input.map(value => this.visit(value, elementSchema));
  }

  /**
   * Iterates through an object's keys and recursively denormalizes its properties.
   */
  visitObject(input: EntityFields, schema: ObjectSchemaNode): EntityFields {
    const result: EntityFields = { ...input };

    for (const key of stringKeysOf(schema)) {
      const localSchema = schema[key];
      // RECURSION ENDS for a field that is `null` or missing: it is left
      // as it is.
      // (nonNullable is a type guard that filters out undefined optional
      // schemas.)
      if (result[key] != null && nonNullable(localSchema)) {
        // RECURSION: every field the schema names.
        result[key] = this.visit(result[key], localSchema);
      }
    }

    return result;
  }

  /**
   * Handles the lookup, caching, and cycle-breaking for a specific Entity.
   */
  visitEntity(id: EntityId, schema: EntitySchemaNode): unknown {
    const { cache } = this;

    // ------------------------------------------------------------------
    // RECURSION ENDS ON A CYCLE: this call has already started to rebuild
    // this entity through this schema. It is not rebuilt again; the copy
    // is returned, finished or not.
    //
    // This is the only thing that stops data that points at itself
    // (`u1.friends = ['u1']`). Without it the walk would go into `u1`,
    // into its friends, into `u1` again, and never return.
    // ------------------------------------------------------------------
    const cached = readVisit(cache, schema, id);
    if (cached) {
      return cached;
    }

    const stored = this.getEntity(id, schema);
    const entity = stored === undefined ? schema.fallback(id) : stored;

    // RECURSION ENDS: the entity is not stored and the schema has no
    // fallback.
    if (!isRecord(entity)) {
      return entity;
    }

    // A new object, so that the stored entity is not written to.
    const entityCopy: EntityFields = { ...entity };

    // REMEMBER: before the hand-off. `RECURSION ENDS ON A CYCLE` above
    // depends on it.
    rememberVisit(cache, schema, id, entityCopy);

    // HAND-OFF: the schema fills in the copy's relations and calls back
    // into `visit` for each of them (`EntitySchema.denormalize`).
    schema.denormalize(entityCopy, this);

    return entityCopy;
  }

  /**
   * The main routing method. Narrows the schema node to one of its three kinds.
   */
  visit(input: unknown, schema: SchemaNode): unknown {
    // 1. Entity Match
    if (isEntitySchema(schema)) {
      // RECURSION ENDS: the schema says "entity" but the value is not an
      // id.
      if (!isEntityId(input)) {
        return input;
      }
      return this.visitEntity(input, schema);
    }

    // RECURSION ENDS: a value that is not an object has nothing inside to
    // walk into.
    if (!isRecord(input)) {
      return input;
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
 * The public denormalize function remains generic `<S>` to provide perfect
 * autocomplete and strict type-safety for the developer using your library.
 *
 * THE BOUNDARY:
 * Same construction as `normalize`. The overload carries the types computed
 * from the schema; the implementation signature describes the runtime values
 * the traversal works on. Nothing can prove the two agree for every `S`, so
 * they are stated side by side instead of forced together with a cast.
 */
export function denormalize<S extends SchemaNode>(
  input: NormalizedResult<ExtractInputType<S>, S>,
  schema: S,
  entities: NormalizedEntities<S> // <-- The developer sees perfect autocomplete here
): ExtractInputType<S>;
export function denormalize(
  input: unknown,
  schema: SchemaNode,
  entities: Entities
): unknown {
  const visitor = new Denormalizer(entities);

  return visitor.visit(input, schema);
}
