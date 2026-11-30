import { planSteps } from '../../normalizer/typed-walk';
import type { SomeStep } from '../../normalizer/typed-walk';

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
  roots: readonly SomeStep[]
): Map<string, readonly string[]> => {
  const into = new Map<string, readonly string[]>();
  for (const [bucket, { listPaths }] of planSteps(roots)) {
    into.set(bucket, listPaths);
  }
  return into;
};
