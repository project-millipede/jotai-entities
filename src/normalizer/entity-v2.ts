import type { Denormalizer } from './denormalize';
import type { Normalizer } from './normalize';
import type {
  CircularMark,
  EntityFields,
  EntityId,
  EntitySchemaDefinition,
  EntitySchemaNode,
  NoUnknownFields,
  SchemaNode,
  SchemaObjectNode
} from './types';
import {
  isArraySchema,
  isEntityId,
  isEntitySchema,
  nonNullable
} from './utils';
import {
  mergeEntityRecord,
  type MergeFieldPolicies,
  type MergeOptions
} from '../merge-v2';
import { stringKeysOf } from '../utils/type-utils';
import { isRecord } from '../utils/guards';

/**
 * Entity-v2
 * =========
 *
 * This file is a replica of `entity.ts` with one targeted behavior change:
 * entity merge logic is delegated to the new policy-driven `merge-v2` engine.
 *
 * Original file remains unchanged.
 *
 * Entry walkthrough for merge integration:
 * 1) Normalize the incoming entity and relationship fields into `processedEntity`.
 * 2) If the entity id already exists, infer merge options from schema definitions.
 * 3) Apply optional application override resolver on top of inferred options.
 * 4) Call `mergeEntityRecord(existing, processedEntity, options)`.
 * 5) Store merged result back in visitor bucket.
 */

/**
 * The entries of an entity schema definition: field name and the schema node
 * declared for that field.
 */
export type DefinitionEntries = Array<[field: string, schema: SchemaNode]>;

export type EntityMergeOptionsResolver = (
  entityKey: string
) => MergeOptions | undefined;

let entityMergeOptionsResolver: EntityMergeOptionsResolver | undefined;
const relationIdOpsPolicy = true as const;

/**
 * Configure merge options lookup from application code.
 *
 * Merge options are inferred from schema definitions by default. This resolver is
 * an optional application-side override/extension layer.
 */
export const configureEntityMergeOptionsResolver = (
  resolver?: EntityMergeOptionsResolver
): void => {
  entityMergeOptionsResolver = resolver;
};

/**
 * Walk a schema node and collect dotted paths that represent relation-id arrays.
 *
 * Rule:
 * - If a field schema is [EntitySchema], that field becomes an id-array merge path.
 * - Plain nested schema objects are traversed recursively.
 */
const collectRelationIdArrayPaths = (
  schemaNode: SchemaNode,
  path: readonly string[],
  output: Set<string>
): void => {
  if (isEntitySchema(schemaNode)) {
    return;
  }

  if (isArraySchema(schemaNode)) {
    const elementSchema = schemaNode[0];
    if (isEntitySchema(elementSchema) && path.length > 0) {
      output.add(path.join('.'));
    }
    return;
  }

  for (const key of stringKeysOf(schemaNode)) {
    const childSchema = schemaNode[key];
    if (!nonNullable(childSchema)) {
      continue;
    }

    collectRelationIdArrayPaths(childSchema, [...path, key], output);
  }
};

const inferMergeOptionsFromSchema = (
  schema: EntitySchemaNode
): MergeOptions | undefined => {
  const relationIdPaths = new Set<string>();
  collectRelationIdArrayPaths(schema.definition, [], relationIdPaths);

  if (relationIdPaths.size === 0) {
    return undefined;
  }

  const fieldPolicies: MergeFieldPolicies = Object.fromEntries(
    [...relationIdPaths].map(path => [path, relationIdOpsPolicy])
  );

  return { fieldPolicies };
};

const mergeOptions = (
  inferred: MergeOptions | undefined,
  override: MergeOptions | undefined
): MergeOptions | undefined => {
  if (!inferred) {
    return override;
  }

  if (!override) {
    return inferred;
  }

  return {
    ...inferred,
    ...override,
    fieldPolicies: {
      ...(inferred.fieldPolicies ?? {}),
      ...(override.fieldPolicies ?? {})
    }
  };
};

/**
 * Resolve effective merge options for this entity schema.
 *
 * Precedence:
 * 1) inferred from schema definition
 * 2) application override from configureEntityMergeOptionsResolver
 */
const resolveMergeOptionsForEntity = (schema: EntitySchemaNode) => {
  const inferred = inferMergeOptionsFromSchema(schema);
  const override = entityMergeOptionsResolver?.(schema.key);
  return mergeOptions(inferred, override);
};

/**
 * Merge helper used by normalize() collision path.
 */
function mergeStrategy(
  schema: EntitySchemaNode,
  existing: EntityFields,
  incoming: EntityFields
): EntityFields {
  const options = resolveMergeOptionsForEntity(schema);

  return mergeEntityRecord(existing, incoming, options);
}

/**
 * A simplified EntitySchema.
 *
 * - Always reads the ID from the "id" property.
 * - The `define` method accepts only a plain object.
 */
export class EntitySchema<
  Input extends object,
  Key extends string,
  Definition extends SchemaObjectNode = {}
> implements EntitySchemaNode<Input, Key, Definition> {
  /**
   * Compile-time carrier for the `Input` type parameter (see
   * `EntitySchemaNode`).
   *
   * Type-only: `declare` emits no code, and the field is optional, so it is
   * never read or written at runtime. The type utilities in `./types` read
   * `Input` from it.
   */
  declare readonly INPUT_TYPE_ANCHOR?: Input;

  /**
   * @param key Bucket name under which entities of this schema are stored.
   * @param definition Relations of this entity. Required: pass `{}` for an
   *   entity without relations. (A default of `{}` cannot be typed as an
   *   arbitrary `Definition` without a cast.)
   */
  constructor(
    public key: Key,
    public definition: Definition
  ) {}

  /**
   * Extends the current schema definition with either:
   *   1) A direct object (`CircularAwareDefinition`) of relationships/fields,
   *      or
   *   2) A callback that receives the current schema (`self`) for cases where a
   *      self-referencing or circular relationship is needed.
   *
   * This single method supports both simple “plain object” extensions and more
   * advanced scenarios like self-referential definitions (e.g. `comments:
   * [self]`).
   *
   * Generics:
   *   - `CircularAwareDefinition` extends `EntitySchemaDefinition<Input>`:
   *     Represents the shape being added to the existing `Definition`.
   *     By extending `EntitySchemaDefinition<Input>`, it ensures we remain
   *     within the expected field relationships for this entity type.
   *
   * Usage Examples:
   *
   *  // Example 1: Passing a plain object
   *  someEntity.define({
   *    commenter: userEntity,
   *    votes: [voteEntity]
   *  });
   *
   *  // Example 2: Self-referencing callback
   *  someEntity.define(self => ({
   *    comments: [self], // 'self' is the same schema, enabling recursive nesting
   *  }));
   *
   * @param definition Either a `CircularAwareDefinition` object, or a callback
   *        `(self: this & CircularMark) => CircularAwareDefinition` that can
   *        reference this same schema for circular/self-nested relationships.
   * @returns The current schema (`this`), but re-typed to include the merged
   *          fields from `CircularAwareDefinition`.
   */
  define<
    CircularAwareDefinition extends EntitySchemaDefinition<Input> &
      SchemaObjectNode &
      NoUnknownFields<Input, CircularAwareDefinition>
  >(
    definition:
      | CircularAwareDefinition
      | ((self: this & CircularMark) => CircularAwareDefinition)
  ): EntitySchema<Input, Key, Definition & CircularAwareDefinition> {
    // `CircularMark` is a type-level brand with no runtime counterpart: the
    // callback receives this very object. The brand only tells the type
    // engine where to stop expanding a self-reference.
    const extendedDefinition =
      typeof definition === 'function'
        ? definition(this as this & CircularMark)
        : definition;

    Object.assign(this.definition, extendedDefinition);

    // Same object, wider definition: `Object.assign` above has just added the
    // new fields, which the static type of this schema cannot reflect by
    // itself. Narrowing from the declared type to the extended one is a plain
    // downcast (every `Definition & X` is a `Definition`).
    const extended: EntitySchema<Input, Key, Definition> = this;
    return extended as EntitySchema<
      Input,
      Key,
      Definition & CircularAwareDefinition
    >;
  }

  /**
   * Extracts the entity's ID from the "id" property.
   *
   * - No `id` property: `undefined`, and the entity is not stored.
   * - An `id` that is not a string: throws a `TypeError`. `schema<T>()`
   *   already rejects such a data type, so this catches data the compiler
   *   does not check, such as parsed JSON.
   */
  getId(input: Input): EntityId | undefined {
    const id = isRecord(input) ? input['id'] : undefined;
    if (id === undefined) {
      return undefined;
    }

    if (!isEntityId(id)) {
      const kind = id === null ? 'null' : typeof id;
      throw new TypeError(
        `Entity "${this.key}": the id must be a string, got ${kind}.`
      );
    }

    return id;
  }

  /**
   * A fallback function. (Not used in this simplified version.)
   */
  fallback(_id: EntityId) {
    return undefined;
  }

  /**
   * Returns the entries in the entity schema definition.
   */
  definitionEntries(): DefinitionEntries {
    const definition: SchemaObjectNode = this.definition;
    const entries: DefinitionEntries = [];

    for (const field of stringKeysOf(definition)) {
      const fieldSchema = definition[field];
      if (nonNullable(fieldSchema)) {
        entries.push([field, fieldSchema]);
      }
    }

    return entries;
  }

  /**
   * Recursively extracts relation IDs and stores normalized entities.
   *
   * Context:
   * - Called during normalization traversal when an object matches this schema.
   * - Uses visitor cache to prevent re-processing the same input (cycle detection).
   *
   * Behavior:
   * - Extracts the entity ID from input.id.
   * - Iterates each relation field defined in this schema.
   * - Recursively normalizes nested entities via visitor.visit().
   * - Stores result in visitor.entities (merged if ID already exists).
   *
   * Side effects:
   * - Adds to visitor.cache (input → id mapping).
   * - Adds/updates visitor.entities[this.key][id].
   *
   * Example:
   *   // Input: nested object with relation objects
   *   input = {
   *     id: 'p1',
   *     title: 'Hello',
   *     comments: [{ id: 'c1', body: 'First' }, { id: 'c2', body: 'Second' }]
   *   }
   *
   *   // Result: ID returned, normalized entities stored in visitor
   *   visitor.entities = {
   *     posts: { p1: { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] } },
   *     comments: {
   *       c1: { id: 'c1', body: 'First' },
   *       c2: { id: 'c2', body: 'Second' }
   *     }
   *   }
   *   returns 'p1'
   */
  normalize(input: Input, visitor: Normalizer) {
    const id = this.getId(input);
    if (id === undefined) return;

    // Register in cache for cycle detection (before recursion).
    visitor.cache.set(input, id);

    // Clone input as entity base; id is validated version of input.id
    const processedEntity: EntityFields = {
      ...input,
      id
    };

    this.definitionEntries().forEach(([key, schema]) => {
      if (
        Object.hasOwn(processedEntity, key) &&
        isRecord(processedEntity[key])
      ) {
        // DESCEND: Recursively normalize nested relations.
        // Input has full objects/arrays (e.g., comments: [{id: 'c1', ...}]).
        processedEntity[key] = visitor.visit(processedEntity[key], schema);
      }
    });

    const existing = visitor.entities[this.key]?.[id];

    // Merge with the entity already stored under this id, or store as new.
    // Stored entities are always objects; the guard narrows the bucket's
    // `object` to the field record the merge engine works on.
    const entity = isRecord(existing)
      ? mergeStrategy(this, existing, processedEntity)
      : processedEntity;

    visitor.addEntity(this, id, entity);

    // ASCEND: Normalization complete.
    // Return ID - full data is in visitor.entities.
    return id;
  }

  /**
   * Recursively expands relation ID fields into full entity objects.
   *
   * Context:
   * - Called during the second pass of denormalization, after the entity has been
   *   fetched from normalized state and cached for cycle detection.
   *
   * Behavior:
   * - Iterates each relation field defined in this entity's schema.
   * - Skips fields not actually present on the entity (via Object.hasOwn check).
   * - Delegates to visitor.visit() to expand IDs into full denormalized entities.
   *
   * Side effects:
   * - Mutates the entity in place (not a pure function).
   * - Relies on visitor's cache for cycle safety (cache is populated before this
   *   method is called, preventing infinite recursion on circular references).
   *
   * Example:
   *   // Normalized state in store
   *   entities: {
   *     posts: { p1: { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] } },
   *     comments: {
   *       c1: { id: 'c1', body: 'First comment' },
   *       c2: { id: 'c2', body: 'Second comment' }
   *     }
   *   }
   *
   *   // Before denormalize: comments field holds just the IDs
   *   entity = { id: 'p1', title: 'Hello', comments: ['c1', 'c2'] }
   *
   *   // After denormalize: comments field holds full comment objects
   *   entity = {
   *     id: 'p1',
   *     title: 'Hello',
   *     comments: [
   *       { id: 'c1', body: 'First comment' },
   *       { id: 'c2', body: 'Second comment' }
   *     ]
   *   }
   */
  denormalize(entity: EntityFields, visitor: Denormalizer): EntityFields {
    this.definitionEntries().forEach(([key, schema]) => {
      if (Object.hasOwn(entity, key)) {
        // DESCEND: Expand relation IDs to full objects.
        // Input has ID strings/arrays (e.g., comments: ['c1', 'c2']).
        entity[key] = visitor.visit(entity[key], schema);
      }
    });

    // ASCEND: Denormalization complete.
    // Return fully expanded entity.
    return entity;
  }
}
