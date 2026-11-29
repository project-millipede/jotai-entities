import type { SchemaNode } from '../../normalizer';
import { compileSchema, type BucketPlan } from '../../normalizer/schema-plan';

/**
 * Schema-derived relations
 * ========================
 *
 * A schema states exactly which fields of an entity refer to other entities.
 * This module reads that statement so the adapter does not have to guess it
 * from the data ("every array of strings is probably a relation").
 *
 * It works nothing out itself. Every entity schema carries its plan
 * (`normalizer/schema-plan.ts`), the same plan the walks follow. What this
 * module adds is the one step the adapter needs and a walk does not: the
 * adapter is addressed by bucket name, so it has to find the schema of a
 * bucket first.
 *
 *   schema<Post>().entity('posts', {
 *     author: userEntity,             // a single relation: no list path
 *     comments: [commentEntity],      // -> list path 'comments'
 *     meta: { editors: [userEntity] } // -> list path 'meta.editors'
 *   })
 *
 * A field like `tags: string[]` is not named by the schema and is therefore
 * not a relation, whatever its values look like.
 */

/**
 * Looks up the plan of one bucket.
 *
 * 1. The plan says which fields of the bucket are relations, of which
 *    kind, and to which bucket each leads (`BucketPlan`).
 * 2. The adapter asks for no more than that. So the plan of a schema
 *    answers it (`createRelationResolver`), and so does anything else
 *    that can name the relations of a bucket.
 *
 * @param bucketKey - The name of the bucket.
 * @returns The plan of that bucket, or `undefined` when nothing describes
 *   such a bucket.
 *
 * @example
 * const resolver = createRelationResolver([post]);
 * resolver('posts')?.listPaths; // ['comments', 'meta.editors']
 * resolver('posts')?.fields;    // author single, comments list, meta fields
 * resolver('users')?.listPaths; // []
 * resolver('drafts');           // undefined
 */
export type RelationResolver = (bucketKey: string) => BucketPlan | undefined;

/**
 * Creates a resolver over every entity schema reachable from `roots`.
 *
 * 1. The roots are gone through once, here: every bucket they reach is
 *    noted with the plan of its schema (`compileSchema`). A look-up
 *    afterwards is a look-up by name and nothing else.
 * 2. Going through the roots locks the schemas. From here on no `define`
 *    can change a relation of them, so what was noted stays right and is
 *    never checked again.
 * 3. All relations therefore have to be defined before the adapter is
 *    created.
 *
 * @param roots - The root schemas the adapter is bound to.
 * @returns The look-up by bucket name.
 *
 * @example
 * const resolver = createRelationResolver([[post]]);
 * resolver('posts')?.listPaths;    // ['comments']
 * resolver('comments')?.listPaths; // []: reached through `post`
 * resolver('drafts');              // undefined
 */
export const createRelationResolver = (
  roots: readonly SchemaNode[]
): RelationResolver => {
  const schemaPlan = compileSchema(roots);

  return bucketKey => schemaPlan.entity(bucketKey);
};

/**
 * The list-relation paths declared for a bucket.
 *
 * `[]` when the schema declares no list relation for this bucket, or does not
 * know the bucket at all.
 */
export const declaredListRelationPaths = (
  resolver: RelationResolver,
  bucketKey: string
): readonly string[] => resolver(bucketKey)?.listPaths ?? [];
