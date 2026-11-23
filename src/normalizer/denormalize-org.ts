import type {
  AnyEntitySchema,
  AnySchema,
  AnySchemaArray,
  AnySchemaObject,
  EntityId,
  NormalizedEntities,
  NormalizedResult,
  Schema
} from './types-original';

import { isEntityId, isEntitySchema, isObject, nonNullable } from './utils';
import { stringKeysOf } from '../utils/type-utils';
import { isArray } from '../utils/type-guards';

export class Denormalizer<S extends AnySchema = any> {
  cache: Record<string, object> = {};

  public entities: NormalizedEntities<S>;

  constructor(entities: NormalizedEntities<S>) {
    // Optionally, you can add a runtime check if needed.
    if (!entities) {
      throw new Error('Entities must be provided.');
    }
    this.entities = entities;
  }

  getEntity(input: EntityId, schema: AnyEntitySchema) {
    return this.entities[schema.key]?.[input];
  }

  visitArray(input: object, schema: AnySchemaArray) {
    const [localSchema] = schema;

    if (isArray(input)) {
      return input.map(value => this.visit(value, localSchema));
    }

    return input;
  }

  visitObject(input: object, schema: AnySchemaObject) {
    const result: Record<string, unknown> = { ...input };

    for (const key of stringKeysOf(schema)) {
      const localSchema = schema[key];
      if (result[key] != null && nonNullable(localSchema)) {
        result[key] = this.visit(result[key], localSchema);
      }
    }

    return result;
  }

  visitEntity(id: EntityId, schema: AnyEntitySchema) {
    const { cache } = this;
    const key = `${schema.key}-${id}`;

    // If we've already processed this entity (even partially), return it.
    if (cache[key]) {
      return cache[key];
    }

    let entity = this.getEntity(id, schema);
    if (entity === undefined) {
      // If the entity is not found, use the fallback (which in the simplified API returns undefined).
      entity = schema.fallback(id);
    }

    if (!isObject(entity)) {
      return entity;
    }

    // Create a shallow copy and immediately store it in the cache.
    // This early assignment is key to breaking cycles.
    const entityCopy = { ...entity };
    cache[key] = entityCopy;

    // Now, proceed to denormalize the copy. If during denormalization this entity is encountered again,
    // the early cache assignment will be used.
    schema.denormalize(entityCopy, this);

    return cache[key];
  }

  visit(input: unknown, schema: AnySchema): unknown {
    if (isEntitySchema(schema)) {
      if (!isEntityId(input)) {
        return input;
      }
      return this.visitEntity(input, schema);
    }

    if (!isObject(input)) {
      return input;
    }

    return isArray(schema)
      ? this.visitArray(input, schema)
      : this.visitObject(input, schema);
  }
}

type SchemaInputType<S extends AnySchema> =
  S extends Schema<infer T> ? T : never;

export function denormalize<S extends AnySchema>(
  input: NormalizedResult<SchemaInputType<S>, S>,
  schema: S,
  entities: NormalizedEntities<S>
): SchemaInputType<S> {
  const visitor = new Denormalizer(entities);
  return visitor.visit(input, schema) as SchemaInputType<S>;
}
