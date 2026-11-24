import type {
  EntitySchemaNode,
  SchemaNode,
  SchemaObjectNode
} from '../../normalizer';
import {
  isArraySchema,
  isEntitySchema,
  nonNullable
} from '../../normalizer/utils';
import { stringKeysOf } from '../../utils/type-utils';

/**
 * Schema-derived relations
 * ========================
 *
 * A schema states exactly which fields of an entity refer to other entities.
 * This module reads that statement so the adapter does not have to guess it
 * from the data ("every array of strings is probably a relation").
 *
 *   schema<Post>().entity('posts', {
 *     author: userEntity,          // -> { path: 'author',   kind: 'single', target: 'users' }
 *     comments: [commentEntity],   // -> { path: 'comments', kind: 'list',   target: 'comments' }
 *     meta: { editor: userEntity } // -> { path: 'meta.editor', kind: 'single', target: 'users' }
 *   })
 *
 * A field like `tags: string[]` is not named by the schema and is therefore
 * not a relation, whatever its values look like.
 */

export const RELATION_KIND = {
  /** The field holds a list of ids. */
  LIST: 'list',
  /** The field holds one id. */
  SINGLE: 'single'
} as const;

export type RelationKind = (typeof RELATION_KIND)[keyof typeof RELATION_KIND];

/**
 * One relation a schema declares on an entity.
 */
export type RelationDescriptor = {
  /**
   * Dotted path of the field inside the entity record.
   * Example: `comments`, `sentiment.voter`.
   */
  path: string;
  kind: RelationKind;
  /** Bucket the referenced entities are stored in. */
  target: string;
};

/**
 * Looks up the relations of one bucket.
 *
 * Returns `undefined` when no schema describes that bucket.
 */
export type RelationResolver = (
  bucketKey: string
) => readonly RelationDescriptor[] | undefined;

const collectRelationDescriptors = (
  definition: SchemaObjectNode,
  basePath: string,
  output: RelationDescriptor[]
): void => {
  for (const field of stringKeysOf(definition)) {
    const fieldSchema = definition[field];
    if (!nonNullable(fieldSchema)) {
      continue;
    }

    const path = basePath ? `${basePath}.${field}` : field;

    if (isEntitySchema(fieldSchema)) {
      output.push({
        path,
        kind: RELATION_KIND.SINGLE,
        target: fieldSchema.key
      });
      continue;
    }

    if (isArraySchema(fieldSchema)) {
      const elementSchema = fieldSchema[0];

      // Only a list OF ENTITIES is a relation the adapter can address. A list
      // of plain objects that contain relations (`items: [{ product }]`) has
      // no dotted path per element and is left to the normalizer.
      if (isEntitySchema(elementSchema)) {
        output.push({
          path,
          kind: RELATION_KIND.LIST,
          target: elementSchema.key
        });
      }
      continue;
    }

    // Plain object schema: its fields live one level deeper in the record.
    collectRelationDescriptors(fieldSchema, path, output);
  }
};

/**
 * Lists the relations an entity schema declares, in definition order.
 */
export const describeEntityRelations = (
  schema: EntitySchemaNode
): RelationDescriptor[] => {
  const output: RelationDescriptor[] = [];
  collectRelationDescriptors(schema.definition, '', output);
  return output;
};

/**
 * Finds the entity schema stored under `bucketKey`, searching breadth-first
 * from the given roots through everything they reference.
 *
 * Breadth-first so that, should two schemas share a key, the one closer to a
 * root is the one found.
 */
const findEntitySchema = (
  roots: readonly SchemaNode[],
  bucketKey: string
): EntitySchemaNode | undefined => {
  const visited = new Set<EntitySchemaNode>();
  const queue: SchemaNode[] = [...roots];

  const enqueueFields = (definition: SchemaObjectNode): void => {
    for (const field of stringKeysOf(definition)) {
      const fieldSchema = definition[field];
      if (nonNullable(fieldSchema)) {
        queue.push(fieldSchema);
      }
    }
  };

  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index];
    if (node === undefined) {
      continue;
    }

    if (isEntitySchema(node)) {
      // Schemas reference each other in cycles (post -> comment -> comment).
      if (visited.has(node)) {
        continue;
      }
      visited.add(node);

      if (node.key === bucketKey) {
        return node;
      }

      enqueueFields(node.definition);
      continue;
    }

    if (isArraySchema(node)) {
      const elementSchema = node[0];
      if (elementSchema !== undefined) {
        queue.push(elementSchema);
      }
      continue;
    }

    enqueueFields(node);
  }

  return undefined;
};

/**
 * Creates a resolver over every entity schema reachable from `roots`.
 *
 * Nothing is cached. Schemas are mutable (`define()` adds relations after the
 * fact, as `setupEntityRelations()`-style wiring does), so each lookup reads
 * the definitions as they are at that moment. Schema graphs are small; the
 * walk costs a handful of property reads.
 */
export const createRelationResolver = (
  roots: readonly SchemaNode[]
): RelationResolver => {
  return bucketKey => {
    const schema = findEntitySchema(roots, bucketKey);
    return schema ? describeEntityRelations(schema) : undefined;
  };
};

/**
 * The list-relation paths declared for a bucket.
 *
 * - `undefined`: no resolver, i.e. the adapter is not bound to a schema.
 * - `[]`: bound to a schema that declares no list relation for this bucket
 *   (or does not know the bucket at all).
 */
export const declaredListRelationPaths = (
  resolver: RelationResolver | undefined,
  bucketKey: string
): readonly string[] | undefined => {
  if (!resolver) {
    return undefined;
  }

  const descriptors = resolver(bucketKey) ?? [];

  return descriptors
    .filter(descriptor => descriptor.kind === RELATION_KIND.LIST)
    .map(descriptor => descriptor.path);
};
