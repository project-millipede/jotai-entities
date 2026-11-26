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

import { isArraySchema, isEntitySchema, nonNullable } from './utils';
import { readVisit } from './visit-cache';
import type { NormalizeVisits } from './visit-cache';
import { isRecord } from '../utils/guards';
import { stringKeysOf } from '../utils/type-utils';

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
 */
export class Normalizer {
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

    // `[]` declares no element schema: there is nothing to normalize against.
    if (elementSchema === undefined) {
      return values;
    }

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
  visitEntity(input: object, schema: EntitySchemaNode): EntityId | undefined {
    const cachedId = readVisit(this.cache, schema, input);
    if (cachedId !== undefined) {
      return cachedId;
    }

    return schema.normalize(input, this);
  }

  /**
   * The main routing method. Narrows the schema node to one of its three kinds.
   */
  visit(input: unknown, schema: SchemaNode): unknown {
    if (!isRecord(input)) {
      return input;
    }

    // 1. Entity Match
    if (isEntitySchema(schema)) {
      return this.visitEntity(input, schema);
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
