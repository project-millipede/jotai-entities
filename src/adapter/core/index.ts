/**
 * Public entry of the graph adapter.
 *
 * An adapter is always created from a schema. The schema is what tells
 * the adapter which fields of an entity are relations.
 *
 * 1. `createGraphAdapter` takes a schema of either notation.
 * 2. `createSchemaBoundGraphAdapter` takes a schema of the literal
 *    notation.
 * 3. `createTypedGraphAdapter` takes a schema of the builder notation.
 */

export * from './types';
export * from './schema-bound';
export * from './typed-walk-bound';
export { createGraphAdapter } from './graph-adapter';
export * from '../common/crud-utils';
