import type { SchemaNode } from '../../normalizer';
import {
  isBuilderSchema,
  type BuilderSchema,
  type Forms,
  type SomeBuilderSchema
} from '../../normalizer/typed-walk';
import type { AdapterStore } from '../common/types';
import {
  createSchemaBoundGraphAdapter,
  type SchemaBoundGraphAdapter,
  type SchemaBoundGraphAdapterInput
} from './schema-bound';
import {
  createTypedGraphAdapter,
  type BuilderGraphAdapter
} from './typed-walk-bound';
import type { GraphAdapterOptions } from './types';

/**
 * `createGraphAdapter` is declared three times.
 *
 * 1. The first two declarations are what a caller sees, one for each
 *    notation of a schema. Each has its own comment below.
 *    a. Builder notation: `{ store, schema: listOf(post) }`.
 *    b. Literal notation: `{ store, schema: [post] }`.
 * 2. The third is what the body is checked against. The body makes no
 *    adapter itself. It picks the function of the notation and calls it.
 *
 * THE UNCHECKED STATEMENT:
 * Nothing holds the first two declarations against the third: that a
 * schema of a notation gets the adapter of that notation is not checked
 * by the compiler.
 *
 * 1. What is stated: a builder schema gets the adapter
 *    `createTypedGraphAdapter` makes, a literal schema the one
 *    `createSchemaBoundGraphAdapter` makes.
 * 2. What stays checked: everything inside the two adapters. Each of the
 *    two functions has one declaration and no cast.
 * 3. What the body gives: no result is written on it, so the compiler
 *    takes what its two calls give, each adapter in its widest form.
 *    a. The body cannot return something that is no adapter.
 *    b. Two declarations whose results are swapped still compile: each
 *       stated result fits a result that holds both adapters.
 * 4. What holds the statement up is the tests: they hold the adapter a
 *    caller gets here against the adapter the function of its notation
 *    makes (`graph-adapter.spec.ts`).
 * 5. The literal declaration stands last. The compiler reports a call
 *    that fits neither declaration with the message of the last one.
 *
 * @example
 * type User = { id: string; name: string };
 * type Post = { id: string; title: string; author: User };
 * const ada: User = { id: 'u1', name: 'Ada' };
 * const store = createStore();
 *
 * // Literal notation: `schema` of `jotai-entities`.
 * const user = schema<User>().entity('users');
 * const post = schema<Post>().entity('posts', { author: user });
 * const adapter = createGraphAdapter({ store, schema: [post] });
 *
 * // Builder notation: `schema`, `listOf` of `jotai-entities/builder`.
 * const user = schema<User>().entity('users', {});
 * const post = schema<Post>().entity('posts', { author: user });
 * const adapter = createGraphAdapter({ store, schema: listOf(post) });
 *
 * // The same for both:
 * adapter.ingest([{ id: 'p1', title: 'Hello', author: ada }]).result;
 * // => ['p1']
 * adapter.graph.query.bucket('users').idList();
 * // => ['u1']
 */

/**
 * Creates the adapter around a schema of the builder notation.
 *
 * 1. The adapter is the one `createTypedGraphAdapter` makes: `graph`,
 *    `ingest`, `ingestPayload`, `normalize`, `denormalize` and `schema`,
 *    typed from what the schema states (`BuilderGraphAdapter`).
 * 2. That it is this adapter is stated, and the compiler does not check
 *    it. See the summary above the three declarations.
 *
 * Type parameters:
 * - `F`: the forms of the schema: the nested data it takes and the id
 *   form of that data.
 * - `ReachedEntities`: the buckets the schema reaches, as they are stored.
 * - `WrittenEntities`: the buckets data is written into along the schema.
 * - `Links`: every relation of each bucket, with the bucket it leads to.
 *
 * @param input - The Jotai store, the root schema written with the
 *   builder, and the options of the adapter.
 * @returns The adapter around that schema.
 *
 * @example
 * const adapter = createGraphAdapter({ store, schema: listOf(post) });
 */
export function createGraphAdapter<
  F extends Forms,
  ReachedEntities extends object,
  WrittenEntities extends ReachedEntities,
  Links
>(input: {
  store: AdapterStore;
  schema: BuilderSchema<F, ReachedEntities, WrittenEntities, Links>;
  options?: GraphAdapterOptions;
}): BuilderGraphAdapter<F, ReachedEntities, WrittenEntities, Links>;
/**
 * Creates the adapter around a schema of the literal notation.
 *
 * 1. The adapter is the one `createSchemaBoundGraphAdapter` makes:
 *    `graph`, `ingest`, `ingestPayload`, `normalize`, `denormalize` and
 *    `schema`, typed from the schema (`SchemaBoundGraphAdapter`).
 * 2. That it is this adapter is stated, and the compiler does not check
 *    it. See the summary above the three declarations.
 * 3. The schema is prepared when the adapter is created: every schema it
 *    reaches is locked, and no `define` can change a relation of them
 *    afterwards.
 *
 * Type parameters:
 * - `S`: the type of the root schema.
 *
 * @param input - The Jotai store, the root schema written as a literal,
 *   and the options of the adapter.
 * @returns The adapter around that schema.
 *
 * @example
 * const adapter = createGraphAdapter({ store, schema: [post] });
 */
export function createGraphAdapter<S extends SchemaNode>(
  input: SchemaBoundGraphAdapterInput<S>
): SchemaBoundGraphAdapter<S>;
/**
 * The body of `createGraphAdapter`, for both notations.
 *
 * UNCHECKED: this declaration is what the compiler checks the body
 * against. No caller sees it, and nothing holds a declaration above to
 * the adapter of its own notation. See the summary above the three
 * declarations.
 *
 * 1. A builder schema carries its plan (`isBuilderSchema`). It goes to
 *    `createTypedGraphAdapter`.
 * 2. Every other schema is a literal one. It goes to
 *    `createSchemaBoundGraphAdapter`.
 *
 * @param input - What a caller handed in under one of the two
 *   declarations above.
 * @returns The adapter of the notation of the schema. Its type is not
 *   written: it is what the two calls give.
 */
export function createGraphAdapter(input: {
  store: AdapterStore;
  schema: SchemaNode | SomeBuilderSchema;
  options?: GraphAdapterOptions;
}) {
  const { store, schema, options } = input;

  if (isBuilderSchema(schema)) {
    return createTypedGraphAdapter({ store, schema, options });
  }

  return createSchemaBoundGraphAdapter({ store, schema, options });
}
