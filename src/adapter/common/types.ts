import type { createStore } from 'jotai/vanilla';
import type { MergeOptions } from '../../merge-v2';

export type AdapterStore = Pick<
  ReturnType<typeof createStore>,
  'get' | 'set' | 'sub'
>;

type RelationArrayLike = readonly unknown[] | unknown[] | undefined;

export type RelationPath<TEntity extends EntityRecord> = Extract<
  {
    [K in keyof TEntity]-?: TEntity[K] extends RelationArrayLike ? K : never;
  }[keyof TEntity],
  string
>;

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
