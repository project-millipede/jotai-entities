/**
 * Public entry of the builder notation: a schema written with calls.
 *
 * 1. `schema` has the name of the package's own `schema`, because it
 *    stands for it. Which of the two a file uses is decided by the
 *    entry it imports from.
 * 2. `normalize` and `denormalize` are not exported from here. They
 *    take a schema of either notation and come from the package entry.
 * 3. The adapter for a builder schema is created with
 *    `createGraphAdapter`, which comes from the adapter entry. This
 *    entry needs no store.
 * 4. The types are the ones the declarations of `normalize` and
 *    `denormalize` name for a builder schema.
 *
 * @example
 * import { listOf, schema } from 'jotai-entities/builder';
 * import { normalize } from 'jotai-entities';
 *
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 *
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 *
 * const ada: User = { id: 'u1', name: 'Ada' };
 * const posts: Post[] = [{ id: 'p1', title: 'Hello', author: ada }];
 *
 * normalize(posts, listOf(post));
 * // => { result: ['p1'],
 * //      entities: {
 * //        posts: { p1: { id: 'p1', title: 'Hello', author: 'u1' } },
 * //        users: { u1: { id: 'u1', name: 'Ada' } } } }
 */

export { listOf, schema } from '../normalizer/typed-walk';
export type {
  BuilderSchema,
  Forms,
  IdForm,
  NestedForm,
  SomeBuilderSchema
} from '../normalizer/typed-walk';
