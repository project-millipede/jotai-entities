import { indexBuckets } from '../../normalizer/schema-plan';
import type { BucketPlan } from '../../normalizer/schema-plan';
import type { SomeBuilderSchema } from '../../normalizer/typed-walk';

/**
 * TEST TOOL. Plans one or more schemas without knowing their types: every
 * bucket they reach, with all its relations.
 *
 * 1. `fields` are the relations of a bucket as a tree: single relations
 *    and list relations, also inside plain objects and inside lists, each
 *    with the bucket it leads to.
 * 2. `listPaths` are the paths of the list relations that are reached
 *    through fields only.
 * 3. It is read off the plan the walk follows: from the plan nodes of
 *    the roots to every entity they reach (`indexBuckets`), as the
 *    adapter reads it. Of every plan it hands on these two parts and no
 *    more, so that a test can hold the whole of it against a value.
 * 4. Where a relation leads, there is the entity it leads to, which has a
 *    `key` and a plan of its own.
 *
 * @param roots - The schemas to start from.
 * @returns The plan of every bucket, by bucket name.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Post = { id: string; author: User; comments: Comment[] };
 *
 * const user = schema<User>().entity('users', {});
 * const comment = schema<Comment>().entity('comments', {});
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: listOf(comment)
 * });
 *
 * const planned = planSteps([listOf(post)]);
 *
 * planned.get('posts');
 * // { fields: [
 * //     { field: 'author',
 * //       node: { kind: 'entity', target: the entity of `users` } },
 * //     { field: 'comments',
 * //       node: { kind: 'entityList', target: the entity of `comments` } }
 * //   ],
 * //   listPaths: ['comments'] }
 * planned.get('drafts');
 * // undefined: the schema reaches no such bucket
 */
export const planSteps = (
  roots: readonly SomeBuilderSchema[]
): Map<string, BucketPlan> => {
  const into = new Map<string, BucketPlan>();
  for (const [bucket, { fields, listPaths }] of indexBuckets(
    roots.map(root => root.node())
  )) {
    into.set(bucket, { fields, listPaths });
  }
  return into;
};

/**
 * TEST TOOL. Describes one or more schemas without knowing their types:
 * every bucket they reach, with the paths of its list relations.
 *
 * 1. It is the list paths of `planSteps`, and nothing more.
 *
 * @param roots - The schemas to start from.
 * @returns The list relation paths by bucket name.
 *
 * @example
 * type User = { id: string; name: string };
 * type Comment = { id: string; body: string };
 * type Meta = { note: string; editors: User[] };
 * type Post = { id: string; author: User; comments: Comment[]; meta: Meta };
 *
 * const user = schema<User>().entity('users', {});
 * const comment = schema<Comment>().entity('comments', {});
 * const post = schema<Post>().entity('posts', {
 *   author: user,
 *   comments: listOf(comment),
 *   meta: schema<Meta>().object({ editors: listOf(user) })
 * });
 *
 * const described = describeSteps([listOf(post)]);
 *
 * described.get('posts');
 * // ['comments', 'meta.editors']
 * described.get('users');
 * // []: a user has no list relation
 * described.get('drafts');
 * // undefined: the schema reaches no such bucket
 */
export const describeSteps = (
  roots: readonly SomeBuilderSchema[]
): Map<string, readonly string[]> => {
  const into = new Map<string, readonly string[]>();
  for (const [bucket, { listPaths }] of planSteps(roots)) {
    into.set(bucket, listPaths);
  }
  return into;
};
