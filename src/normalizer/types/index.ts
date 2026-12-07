// ============================================================================
// THE TYPE ENGINE: public types
// ============================================================================
//
// The engine is split over five files plus two shared helper files:
//
//   types.common.ts      base types, what a schema is, the "some schema" guard
//   types.atomic.ts      the bucket walk: detectors, handlers, router
//   types.result.ts      data type + schema -> the data with ids (normalize)
//   types.input.ts       schema -> the data type (denormalize)
//   types.relations.ts   which fields of an entity are relations, and where
//                        they lead
//
//   types.shape.ts       how an entity schema is recognised (shared)
//   types.buckets.ts     merging single-bucket records into one object (shared)
//
// The public names are listed one by one. The files also export helpers for
// each other (`IsEntity`, `RouteSchema`, `SkipSelfReference`, ...); those are
// internal and deliberately not exported from here.
// ============================================================================

export type {
  ArraySchemaNode,
  CircularMark,
  DefineArgument,
  DefinitionAsFunction,
  DefinitionAsObject,
  Dictionary,
  Entities,
  EntityDefinition,
  EntityDefinitionFor,
  EntityFields,
  EntityId,
  EntitySchemaDefinition,
  EntitySchemaNode,
  NoUnknownFields,
  ObjectSchemaNode,
  OnlyKnownFields,
  Schema,
  SchemaNode
} from './types.common';

export type {
  NormalizedEntities,
  NormalizedEntitiesUnion
} from './types.atomic';

export type {
  EntityIdType,
  EntityType,
  NormalizedData,
  NormalizedEntity,
  NormalizedResult
} from './types.result';

export type { DenormalizedResult, ExtractInputType } from './types.input';

export type {
  ListRelationPath,
  ListRelationPathsByBucket,
  RelationLink,
  RelationLinksByBucket,
  RelationLinksOf
} from './types.relations';
