import type { SchemaNode } from '../../normalizer';
import { indexBuckets, prepareSchemasOf } from '../../normalizer/schema-plan';
import type { BucketPlan, PlanNode } from '../../normalizer/schema-plan';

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
 * Creates a resolver over every entity the plan nodes of the roots reach.
 *
 * 1. It is the one place a resolver is made. Both notations of a schema
 *    come here: a compiled schema through `createRelationResolver`, a
 *    schema written with calls with the plan node it states.
 * 2. The roots are gone through once, here: every bucket they reach is
 *    noted with its plan (`indexBuckets`). A look-up afterwards is a
 *    look-up by name and nothing else.
 * 3. It reads the plan the walks go along. So the adapter is told what
 *    `normalize` and `denormalize` follow, and nothing beside it.
 *
 * @param roots - The plan nodes of the roots the adapter is bound to.
 * @returns The look-up by bucket name.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = { id: string; author: User; comments: Comment[] };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment]
 * });
 *
 * // The root is a list of posts; `prepareSchemasOf` gives its plan node.
 * const resolver = createPlanResolver([prepareSchemasOf([post])]);
 *
 * resolver('posts')?.listPaths;
 * // ['comments']
 * resolver('comments')?.listPaths;
 * // []: reached through `post`, and it has no list relation
 * resolver('drafts');
 * // undefined: the roots reach no such bucket
 */
export const createPlanResolver = (
  roots: readonly PlanNode[]
): RelationResolver => {
  const plans = indexBuckets(roots);

  return bucketKey => plans.get(bucketKey);
};

/**
 * Creates a resolver over every entity schema reachable from `roots`.
 *
 * 1. Every root is prepared (`prepareSchemasOf`), which compiles it and locks
 *    its schemas. From here on no `define` can change a relation of them,
 *    so what is noted stays right and is never checked again.
 * 2. All relations therefore have to be defined before the adapter is
 *    created.
 * 3. The resolver itself is made by `createPlanResolver`, from the plan
 *    nodes of the prepared roots.
 *
 * @param roots - The root schemas the adapter is bound to.
 * @returns The look-up by bucket name.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = { id: string; author: User; comments: Comment[] };
 *
 * const user = schema<User>().entity('users');
 * const comment = schema<Comment>().entity('comments');
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: [comment]
 * });
 *
 * // The root is a list of posts.
 * const resolver = createRelationResolver([[post]]);
 *
 * resolver('posts')?.listPaths;
 * // ['comments']
 * resolver('comments')?.listPaths;
 * // []: reached through `post`, and it has no list relation
 * resolver('drafts');
 * // undefined: the roots reach no such bucket
 */
export const createRelationResolver = (
  roots: readonly SchemaNode[]
): RelationResolver => createPlanResolver(roots.map(prepareSchemasOf));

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
