// ============================================================================
// STRUCTURAL ENTITY MATCHER
// ============================================================================
//
// Shared by every version of the type engine (`all.ts` and the four
// `types.*.ts` files). It answers "is this an entity schema?" and "which data
// type does it describe?" without importing the `EntitySchema` class.
// ============================================================================

/**
 * The three properties that carry an entity schema's type parameters.
 *
 * The type engine asks "is `S` an entity schema?" against this shape and
 * then reads `InputOf<S>`, `S['key']` and `S['definition']`. That is three
 * property lookups.
 *
 * Why not match against the class (`EntitySchema<infer Input, ...>`):
 * - The compiler would compare every member of the class, methods included.
 *   That works, but costs about half as much compiler work again.
 * - It would tie the type engine to the implementation: a change to any
 *   method of the class could change what the engine accepts.
 *
 * `INPUT_TYPE_ANCHOR` is optional (see `EntitySchemaNode` in `all.ts`), so
 * what tells an entity schema apart here is `key` being a string and
 * `definition` being an object.
 */
export type EntitySchemaShape = {
  readonly INPUT_TYPE_ANCHOR?: object;
  readonly key: string;
  readonly definition: object;
};

/**
 * The entity data type an entity schema describes.
 *
 * Contract:
 * - Input: `S`, an entity schema
 * - Result: its `Input` type parameter
 *
 * Step-by-step:
 * 1) Read phase:
 *    `S['INPUT_TYPE_ANCHOR']`
 *    - The anchor is optional, so reading it gives `Input | undefined`.
 *
 * 2) Strip phase:
 *    `NonNullable<...>`
 *    - Removes the `undefined` that only the `?` added.
 *
 * Example outcomes:
 * - `InputOf<typeof postEntity>` -> `Post`
 */
export type InputOf<S extends EntitySchemaShape> = NonNullable<
  S['INPUT_TYPE_ANCHOR']
>;
