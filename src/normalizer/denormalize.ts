import type {
  EntityId,
  NormalizedEntities,
  NormalizedResult,
  Entities // <-- The base runtime dictionary shape from your types
} from './types';

import { isEntityId, isEntitySchema, isObject, nonNullable } from './utils';
import { stringKeysOf } from '../utils/type-utils';
import { isArray } from '../utils/type-guards';
import { EntitySchema } from './entity-v2';
// import { ExtractInputType } from './types/types.input';
import { ExtractInputType } from './types/all';

// ============================================================================
// STRUCTURAL INPUT EXTRACTOR
// ============================================================================

/**
 * Mathematically reverses a schema to determine the original input type it represents.
 * Replaces the old `SchemaInputType`.
 * Uses pure structural inference (no `AnySchema` aliases needed).
 */
// export type ExtractInputType<S> =
//   // 1. If it's an Entity, extract its `Input` generic.
//   S extends EntitySchema<infer Input, infer Key, infer Definition>
//     ? Input
//     : // 2. If it's an Array, recursively extract the elements.
//       S extends readonly (infer ElementSchema)[]
//       ? ExtractInputType<ElementSchema>[]
//       : // 3. If it's an Object, recursively extract all values.
//         S extends Record<string, unknown>
//         ? {
//             [K in keyof S]: ExtractInputType<S[K]>;
//           }
//         : // 4. Fallback
//           never;

// ============================================================================
// DENORMALIZER CLASS (Strictly Typed, Non-Generic)
// ============================================================================

/**
 * By NOT making this class generic, we completely avoid TypeScript's "Excessive stack depth"
 * compiler crashes. The class only needs to know it operates on a valid `Entities` dictionary.
 */
export class Denormalizer {
  cache: Record<string, object> = {};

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
   * Completely cast-free and strictly typed!
   */
  getEntity(input: EntityId, schema: EntitySchema<object, string>) {
    return this.entities[schema.key]?.[input];
  }

  /**
   * Iterates through an array and recursively denormalizes its items.
   */
  visitArray(input: unknown, schema: readonly unknown[]) {
    const [localSchema] = schema;

    if (isArray(input)) {
      return input.map(value => this.visit(value, localSchema));
    }

    return input;
  }

  /**
   * Iterates through an object's keys and recursively denormalizes its properties.
   */
  visitObject(input: unknown, schema: Record<string, unknown>) {
    if (!isObject(input)) return input;

    // Safely cast the input to a Record so we can iterate over it
    const result: Record<string, unknown> = {
      ...(input as Record<string, unknown>)
    };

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
  visitEntity(
    id: EntityId,
    schema: EntitySchema<object, string> & {
      // Safely defining optional class methods so TS knows they might exist
      fallback?: (id: EntityId) => object | undefined;
      denormalize?: (entity: object, context: Denormalizer) => void;
    }
  ) {
    const { cache } = this;
    const key = `${schema.key}-${id}`;

    // If we've already processed this entity (even partially), return it to break cycles.
    if (cache[key]) {
      return cache[key];
    }

    // Attempt to get entity, use fallback if it exists
    let entity = this.getEntity(id, schema);
    if (entity === undefined && schema.fallback) {
      entity = schema.fallback(id);
    }

    if (!isObject(entity)) {
      return entity;
    }

    // Create a shallow copy and immediately store it in the cache.
    // This early assignment is key to breaking infinite circular loops!
    const entityCopy = { ...entity };
    cache[key] = entityCopy;

    // Proceed to denormalize the nested relations of the copy
    if (schema.denormalize) {
      schema.denormalize(entityCopy, this);
    }

    return cache[key];
  }

  /**
   * The main routing method. Uses strictly typed type-guards to determine the schema shape.
   */
  visit(input: unknown, schema: unknown): unknown {
    // 1. Entity Match
    if (isEntitySchema(schema)) {
      if (!isEntityId(input)) {
        return input;
      }
      return this.visitEntity(input, schema);
    }

    if (!isObject(input)) {
      return input;
    }

    // 2. Array Match
    if (isArray(schema)) {
      return this.visitArray(input, schema);
    }

    // 3. Object Match
    if (isObject(schema)) {
      return this.visitObject(input, schema as Record<string, unknown>);
    }

    return input;
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * The public denormalize function remains generic `<S>` to provide perfect
 * autocomplete and strict type-safety for the developer using your library.
 */
export function denormalize<S>(
  input: NormalizedResult<ExtractInputType<S>, S>,
  schema: S,
  entities: NormalizedEntities<S> // <-- The developer sees perfect autocomplete here
): ExtractInputType<S> {
  // THE BOUNDARY CAST:
  // By casting to `unknown` and then to `Entities`, we instantly short-circuit
  // the compiler. It stops trying to calculate the infinite depth of `S`.
  const visitor = new Denormalizer(entities as unknown as Entities);

  return visitor.visit(input, schema) as ExtractInputType<S>;
}
