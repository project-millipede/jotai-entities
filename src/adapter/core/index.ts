/**
 * Public entry of the graph adapter.
 *
 * An adapter is always created from a schema, with
 * `createSchemaBoundGraphAdapter` or `createRegistryBoundGraphAdapter`. The
 * schema is what tells the adapter which fields of an entity are relations.
 */

export * from './types';
export * from './schema-bound';
export * from '../common/crud-utils';
