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

    // Not a list, or `[]` declares no element schema: nothing to expand.
    if (!isArray(input) || elementSchema === undefined) {
      return input;
    }

    return input.map(value => this.visit(value, elementSchema));
  }

  /**
   * Iterates through an object's keys and recursively denormalizes its properties.
   */
  visitObject(input: EntityFields, schema: ObjectSchemaNode): EntityFields {
    const result: EntityFields = { ...input };

    for (const key of stringKeysOf(schema)) {
      const localSchema = schema[key];
      // nonNullable acts as a type guard to filter out undefined optional schemas
      if (result[key] != null && nonNullable(localSchema)) {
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

    // If we've already processed this entity (even partially), return it to break cycles.
    const cached = readVisit(cache, schema, id);
    if (cached) {
      return cached;
    }

    // Attempt to get entity, use the schema's fallback if it is missing
    const stored = this.getEntity(id, schema);
    const entity = stored === undefined ? schema.fallback(id) : stored;

    if (!isRecord(entity)) {
      return entity;
    }

    // A new object for this entity, remembered before its relations are
    // filled in:
    // 1. `schema.denormalize` below writes into the object it is given.
    //    Without the copy it would write into the stored entity and replace
    //    the ids in the caller's normalized data with objects.
    // 2. A relation that leads back to this entity finds the copy in the
    //    cache and the walk ends.
    const entityCopy: EntityFields = { ...entity };
    rememberVisit(cache, schema, id, entityCopy);

    // Turn the ids in the copy's relation fields back into entities.
    schema.denormalize(entityCopy, this);

    return entityCopy;
  }

  /**
   * The main routing method. Narrows the schema node to one of its three kinds.
   */
  visit(input: unknown, schema: SchemaNode): unknown {
    // 1. Entity Match
    if (isEntitySchema(schema)) {
      if (!isEntityId(input)) {
        return input;
      }
      return this.visitEntity(input, schema);
    }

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
