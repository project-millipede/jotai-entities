import type { EntityId, Entities, NormalizedData } from './types';

import { isEntitySchema, isObject, nonNullable } from './utils';
import { stringKeysOf } from '../utils/type-utils';
import { EntitySchema } from './entity-v2';

// ============================================================================
// NORMALIZER CLASS (Strictly Typed, Non-Generic)
// ============================================================================

/**
 * By keeping this class non-generic, we completely avoid TypeScript's "Excessive stack depth"
 * compiler crashes. The class only needs to know it operates on a valid `Entities` dictionary.
 */
export class Normalizer {
  // Strictly typed to the base runtime dictionary shape
  entities: Entities = {};

  // Safely uses `unknown` for the cache keys (since references can be any object)
  cache = new Map<unknown, EntityId>();

  /**
   * Safely adds an entity to the dictionary using the schema's string key.
   * Replaced AnyEntitySchema -> EntitySchema<object, string>
   */
  addEntity(
    schema: EntitySchema<object, string>,
    id: EntityId,
    processedEntity: object
  ) {
    const obj = (this.entities[schema.key] ||= {});
    obj[id] = processedEntity;
  }

  /**
   * Iterates through array values and normalizes them.
   * Replaced AnySchemaArray -> readonly unknown[]
   */
  visitArray(input: unknown, schema: readonly unknown[]) {
    const localSchema = schema[0];
    // Cast to object is safe here because this method is only called if input is an object
    return Object.values(input as object).map(value =>
      this.visit(value, localSchema)
    );
  }

  /**
   * Iterates through an object's keys and normalizes its properties.
   * Replaced AnySchemaObject -> Record<string, unknown>
   */
  visitObject(input: Record<string, unknown>, schema: Record<string, unknown>) {
    const result: Record<string, unknown> = { ...input };

    for (const key of stringKeysOf(schema)) {
      const localSchema = schema[key];

      // nonNullable acts as a type guard to filter out undefined optional schemas
      if (nonNullable(localSchema)) {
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
   * Handles caching to break circular references, then normalizes the entity.
   */
  visitEntity(
    input: object,
    schema: EntitySchema<object, string> & {
      // Define the method signature so TS knows normalize exists on this class instance
      normalize: (input: object, context: Normalizer) => EntityId;
    }
  ) {
    const cachedId = this.cache.get(input);
    if (cachedId !== undefined) {
      return cachedId;
    }

    return schema.normalize(input, this);
  }

  /**
   * The main routing method. Uses strictly typed type-guards to determine the schema shape.
   */
  visit(input: unknown, schema: unknown): unknown {
    if (!isObject(input)) {
      return input;
    }

    // 1. Entity Match
    if (isEntitySchema(schema)) {
      // Cast the schema so TS knows it has the normalize method
      return this.visitEntity(input, schema as any);
    }

    // 2. Array Match
    if (Array.isArray(schema)) {
      return this.visitArray(input, schema);
    }

    // 3. Object Match
    return this.visitObject(
      input as Record<string, unknown>,
      schema as Record<string, unknown>
    );
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * The public normalize function remains fully generic to provide perfect
 * autocomplete and strict type-safety for the developer using your library.
 */
export function normalize<I extends object, S>(
  input: I,
  schema: S
): NormalizedData<I, S> {
  if (!input || typeof input !== 'object') {
    throw new Error(
      `Unexpected input given to normalize. Expected type to be "object", found "${
        input === null ? 'null' : typeof input
      }".`
    );
  }

  const visitor = new Normalizer();
  const result = visitor.visit(input, schema);

  // THE BOUNDARY CAST:
  // By casting to `unknown` and then to `NormalizedData<I, S>`, we instantly short-circuit
  // the compiler. It stops trying to calculate the infinite recursive depth of `S`,
  // eliminating all `ts(2321)` Stack Depth errors instantly!
  return {
    entities: visitor.entities,
    result
  } as unknown as NormalizedData<I, S>;
}
