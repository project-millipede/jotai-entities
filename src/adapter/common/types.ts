import type { createStore } from 'jotai/vanilla';
import type { MergeOptions } from '../../merge-v2';

export type AdapterStore = Pick<
  ReturnType<typeof createStore>,
  'get' | 'set' | 'sub'
>;

type RelationArrayLike = readonly unknown[] | unknown[] | undefined;

/**
 * Names of the relation-id fields on an entity.
 *
 * - Entity with known fields: the keys whose value is an array.
 * - Entity with a string index signature (an adapter created without a bucket
 *   map, or a bucket typed as plain `EntityRecord`): any `string`. There are no
 *   known fields to pick from, and filtering an index signature by value type
 *   would leave `never`, which makes every relation call uncallable.
 */
export type RelationPath<TEntity extends EntityRecord> =
  string extends keyof TEntity
    ? string
    : Extract<
        {
          [K in keyof TEntity]-?: TEntity[K] extends RelationArrayLike
            ? K
            : never;
        }[keyof TEntity],
        string
      >;

/**
 * Type-level tag for a bucket map that states its list relation paths.
 *
 * The key is a symbol so that it never shows up as a bucket: bucket keys are
 * the map's STRING keys (`BucketKey`). The symbol is only declared, never
 * created; a bucket map is a type and has no runtime value to put it on.
 *
 * Why a symbol here, when `INPUT_TYPE_ANCHOR` on a schema is a plain optional
 * field:
 * - An optional field cannot tell a tagged map from an untagged one. Every
 *   bucket map would match `WithRelationPaths`, and a plain adapter would
 *   lose its relation paths (`never`).
 * - A required field would be one of the map's string keys, so it would
 *   count as a bucket: `bucket('RELATION_PATHS_ANCHOR')` would be accepted,
 *   with the paths map as its "entity record".
 * - The cost of the symbol is that its identity is part of the exported
 *   declarations.
 */
declare const RELATION_PATHS: unique symbol;

/**
 * Attaches list relation paths to a bucket map: `TPaths` maps a bucket key to
 * the union of that bucket's list relation paths.
 *
 *   type Buckets = { posts: Post } & WithRelationPaths<{ posts: 'comments' }>;
 *
 * The schema-bound adapters build their bucket maps this way, from the schema.
 * It is not meant for a plain `createGraphAdapter`: without a schema the
 * runtime cannot enforce what the types would then claim.
 */
export type WithRelationPaths<TPaths> = {
  readonly [RELATION_PATHS]: TPaths;
};

/**
 * The list relation paths of one bucket.
 *
 * - Bucket map tagged with `WithRelationPaths` (bound to a schema): exactly
 *   the paths the schema declares for that bucket; `never` for a bucket the
 *   schema does not describe.
 * - Untagged bucket map: derived from the entity type, see `RelationPath`.
 */
export type BucketRelationPath<
  TBuckets extends EntityBucketMap,
  K extends BucketKey<TBuckets>
> =
  TBuckets extends WithRelationPaths<infer TPaths>
    ? K extends keyof TPaths
      ? Extract<TPaths[K], string>
      : never
    : RelationPath<TBuckets[K]>;

export type EntityRecord = Record<string, unknown>;

export type EntityBucketMap = Record<string, EntityRecord>;

export type BucketKey<TBuckets extends EntityBucketMap> = Extract<
  keyof TBuckets,
  string
>;

export type BucketDictionary<TEntity extends EntityRecord> = Record<
  string,
  TEntity | undefined
>;

export type NormalizedPayload<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  TResult = unknown
> = {
  entities: Partial<{
    [K in BucketKey<TBuckets>]: BucketDictionary<TBuckets[K]> | undefined;
  }>;
  result: TResult;
};

/**
 * What ingest requires of a payload at compile time: an object of buckets and
 * a result. Nothing more.
 *
 * Ingest does not trust the payload beyond that. Every bucket and every entity
 * is checked with a guard before it is stored, and anything that is not an
 * entity record is skipped. Declaring the input this loosely is what lets a
 * payload typed from a schema (`NormalizedData<I, S>`) and a payload typed from
 * a bucket map (`NormalizedPayload<TBuckets>`) both be passed in as they are.
 */
export type IngestPayload = {
  entities: object;
  result: unknown;
};

export const RELATION_OP_KIND = {
  PATCH: 'patch',
  APPEND: 'append',
  PREPEND: 'prepend',
  REMOVE: 'remove',
  REPLACE: 'replace'
} as const;

type RelationOpsPatchByDiff = {
  kind?: typeof RELATION_OP_KIND.PATCH;
  add?: readonly string[];
  remove?: readonly string[];
};

type RelationOpsPatchByIds = {
  kind:
    | typeof RELATION_OP_KIND.APPEND
    | typeof RELATION_OP_KIND.PREPEND
    | typeof RELATION_OP_KIND.REMOVE
    | typeof RELATION_OP_KIND.REPLACE;
  ids: readonly string[];
};

/**
 * Patch instructions for a normalized relation-id array.
 *
 * Execution order is fixed:
 * 1) Remove phase
 *    - Remove every id listed in `remove`.
 *    - Retained ids keep their original order.
 * 2) Add phase
 *    - Append ids from `add` in the given order.
 *    - Only ids not already present are appended (dedupe).
 *
 * Guarantees:
 * - No duplicates in final array.
 * - No holes.
 * - Stable retained order.
 * - If an id is in both `remove` and `add`, it is re-added at the tail.
 *
 * Neutral behavior:
 * - The merge engine is policy-neutral.
 * - Caller encodes intent by shaping `add`/`remove`.
 *
 * Common patterns:
 * - Append one id:
 *   { add: ['c9'] }
 *
 * - Remove one id:
 *   { remove: ['c2'] }
 *
 * - Replace full list:
 *   { remove: existingIds, add: nextIds }
 *
 * - Insert at head (prepend):
 *   // existingIds = ['a', 'b']
 *   { remove: existingIds, add: ['c', ...existingIds] }
 *   // result => ['c', 'a', 'b']
 */
export type RelationOpsPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  relationPath: string;
} & (RelationOpsPatchByDiff | RelationOpsPatchByIds);

export type EntityMergePatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  partial: Partial<TBuckets[K]> & EntityRecord;
  options?: MergeOptions;
};

export type DeleteEntityPatch<
  TBuckets extends EntityBucketMap = EntityBucketMap,
  K extends BucketKey<TBuckets> = BucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  cascade?: boolean;
};

export const ADAPTER_MUTATION_KIND = {
  INGEST: 'ingest',
  ENTITY_MERGE: 'entity.merge',
  RELATION_OPS: 'relation.ops',
  ENTITY_DELETE: 'entity.delete'
} as const;

export type AdapterMutationKind =
  (typeof ADAPTER_MUTATION_KIND)[keyof typeof ADAPTER_MUTATION_KIND];

type AdapterEntityMutationTarget = {
  bucketKey: string;
  id: string;
};

export type AdapterIngestMutationEvent = {
  kind: typeof ADAPTER_MUTATION_KIND.INGEST;
  bucketKeys: string[];
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
};

export type AdapterEntityMergeMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.ENTITY_MERGE;
  changed: boolean;
};

export type AdapterRelationOpsMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.RELATION_OPS;
  relationPath: string;
  changed: boolean;
};

export type AdapterEntityDeleteMutationEvent = AdapterEntityMutationTarget & {
  kind: typeof ADAPTER_MUTATION_KIND.ENTITY_DELETE;
  deleted: boolean;
};

/**
 * Adapter mutation callback payload.
 *
 * `kind` is a strict discriminant. Consumers should switch on `kind` and
 * handle each variant exhaustively.
 */
export type AdapterMutationEvent =
  | AdapterIngestMutationEvent
  | AdapterEntityMergeMutationEvent
  | AdapterRelationOpsMutationEvent
  | AdapterEntityDeleteMutationEvent;

export type AdapterOptions = {
  onMutation?: (event: AdapterMutationEvent) => void;
  onDeleteCascade?: (input: { bucketKey: string; id: string }) => void;
};
