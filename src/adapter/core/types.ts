import type { Atom } from 'jotai/vanilla';
import type {
  AdapterMutationEvent,
  AdapterOptions,
  AdapterStore,
  BucketKey,
  BucketRelationPath,
  DeleteEntityPatch,
  EntityBucketMap,
  EntityFieldsOf,
  EntityMergePatch,
  LinkedEntityOf,
  NormalizedPayload
} from '../common/types';
import type { EntityCrudUtils } from '../common/crud-utils';

/**
 * The names for what `linkedEntityAtom` hands out, for code that has to
 * state the type: the props of a component that is passed such an atom.
 *
 * @example
 * type Buckets = GraphBucketMapFromSchema<[typeof post]>;
 * type CommentAtom = LinkedAtomOf<Buckets, 'comments'>;
 * type LinkedComment = LinkedEntityOf<Buckets, 'comments'>;
 */
export type { LinkedAtomOf, LinkedEntityOf } from '../common/types';

export type GraphBucketMap = EntityBucketMap;

export type GraphBucketKey<TBuckets extends GraphBucketMap> =
  BucketKey<TBuckets>;

export type GraphAtomSelectors<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  /**
   * Atom of the `result` of the payload that was ingested last.
   *
   * 1. `undefined` until the first ingest.
   * 2. Every ingest stores its `result` here, so the atom shows the latest
   *    one, not the result of one particular call.
   * 3. It is one atom per adapter: reading the property again gives the same
   *    atom.
   *
   * @example
   * adapter.ingest.normalized({ entities, result: ['p1', 'p2'] });
   * store.get(adapter.selectors.resultAtom);
   * // => ['p1', 'p2']
   */
  resultAtom: Atom<TResult | undefined>;

  /**
   * Atom of the keys of the buckets that hold at least one entity.
   *
   * 1. The keys are in the order in which the buckets first got an entity.
   * 2. A bucket that loses its last entity leaves the list, and joins its end
   *    again when it gets a new one.
   * 3. The list changes only when a bucket appears or goes: another entity
   *    in a bucket that is listed notifies nobody.
   *
   * @example
   * // posts and users hold entities; comments is described but empty.
   * store.get(adapter.selectors.bucketKeysAtom);
   * // => ['posts', 'users']
   */
  bucketKeysAtom: Atom<Array<GraphBucketKey<TBuckets>>>;

  /**
   * Atom of stable entity-id order for one entity type.
   * Example: `orderAtom('posts')` => Atom<['p1', 'p2']>.
   */
  orderAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K
  ) => Atom<string[]>;

  /**
   * Atom of entity count for one entity type.
   * Example: `sizeAtom('posts')` => Atom<2>.
   */
  sizeAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K
  ) => Atom<number>;

  /**
   * Atom of one whole entity record by entity type + id: its fields joined
   * with its lists. It notifies when either changes.
   * Example: `entityAtom('posts', 'p1')` => Atom<{ id: 'p1', ... } | undefined>.
   */
  entityAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ) => Atom<TBuckets[K] | undefined>;

  /**
   * Atom of the fields of one entity: its record without its list relations.
   *
   * 1. `undefined` while the entity does not exist.
   * 2. A change of the ids in one of the entity's lists does not notify it.
   *    Read this atom, not `entityAtom`, where only fields are shown.
   *
   * Example: `entityFieldsAtom('posts', 'p1')` => Atom<{ id: 'p1', title: '...' } | undefined>.
   */
  entityFieldsAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ) => Atom<EntityFieldsOf<TBuckets, K> | undefined>;

  /**
   * Atom of relation-path names currently tracked for one entity.
   * Example: `relationPathListAtom('posts', 'p1')` => Atom<['comments', 'votes']>.
   */
  relationPathListAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ) => Atom<Array<BucketRelationPath<TBuckets, K>>>;

  /**
   * Atom of relation ids for one relation path on one entity.
   * Example: `relationIdListAtom('posts', 'p1', 'comments')` => Atom<['c1', 'c2'] | undefined>.
   */
  relationIdListAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string,
    relationPath: BucketRelationPath<TBuckets, K>
  ) => Atom<string[] | undefined>;
};

/**
 * The selector of linked entities. It is built on top of the slice
 * selectors (`GraphAtomSelectors`) and the plan of the bound schema.
 */
export type GraphLinkedSelectors<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = {
  /**
   * Atom of one linked entity: the entity as it is stored, with every
   * relation exchanged for an atom.
   *
   * 1. A single relation is the atom of the related entity.
   * 2. A list relation is one atom; its value is the list of the atoms of
   *    its entities.
   * 3. Everything else is the stored value. `undefined` while the entity is
   *    not stored.
   * 4. It notifies when the entity itself changes. A change of a related
   *    entity, or of the ids inside a list, notifies the reader of that
   *    atom and not this one.
   * 5. A related entity that is not stored has an atom that holds
   *    `undefined`, and tells its reader when the entity arrives.
   *
   * @example
   * const post = store.get(linkedEntityAtom('posts', 'p1'));
   * // post.title              => 'Hello'
   * // store.get(post.author)  => { id: 'u1', name: 'Ada' }
   * // store.get(post.comments)
   * // => [linkedEntityAtom('comments', 'c1'), linkedEntityAtom('comments', 'c2')]
   */
  linkedEntityAtom: <K extends GraphBucketKey<TBuckets>>(
    entityType: K,
    id: string
  ) => Atom<LinkedEntityOf<TBuckets, K> | undefined>;
};

/** Every selector an adapter hands out. */
export type GraphSelectors<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = GraphAtomSelectors<TBuckets, TResult> & GraphLinkedSelectors<TBuckets>;

export type GraphEntityAtomDebugEntry<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = {
  bucketKey: GraphBucketKey<TBuckets>;
  id: string;
  selectorAtomId: number;
  recordAtomId?: number;
  relationPaths: string[];
  value: TBuckets[GraphBucketKey<TBuckets>] | undefined;
};

export type GraphEntityAtomReuse = {
  recordAtomId: number;
  entityKeys: string[];
};

export type GraphEntityAtomSummary = {
  bucketKey: string;
  entityCount: number;
  uniqueEntityKeyCount: number;
  uniqueSelectorAtomCount: number;
  uniqueRecordAtomCount: number;
  oneSelectorAtomPerEntity: boolean;
  oneRecordAtomPerEntity: boolean;
  reusedRecordAtoms: GraphEntityAtomReuse[];
};

export type GraphEntityAtomVerification = {
  ok: boolean;
  violations: string[];
  summary: GraphEntityAtomSummary;
};

export type GraphAdapterDebug<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = {
  listEntityAtoms: (
    bucketKey?: GraphBucketKey<TBuckets>
  ) => GraphEntityAtomDebugEntry<TBuckets>[];
  summarizeEntityAtoms: (
    bucketKey?: GraphBucketKey<TBuckets>
  ) => GraphEntityAtomSummary;
  verifyEntityAtoms: (
    bucketKey?: GraphBucketKey<TBuckets>
  ) => GraphEntityAtomVerification;
  logEntityAtoms: (bucketKey?: GraphBucketKey<TBuckets>) => void;
  logEntityAtomSummary: (bucketKey?: GraphBucketKey<TBuckets>) => void;
  subscribeEntity: <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K,
    id: string,
    listener: (value: TBuckets[K] | undefined) => void
  ) => () => void;
};

export type GraphRelationIdsInput<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = {
  bucketKey: K;
  id: string;
  relationPath: BucketRelationPath<TBuckets, K>;
};

export type GraphRelationIdsWriteInput<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = GraphRelationIdsInput<TBuckets, K> & {
  ids: readonly string[];
};

export type GraphRelationOpsApi<
  TBuckets extends GraphBucketMap = GraphBucketMap
> = {
  /**
   * Append new unique ids to a relation id list.
   * Returns `true` only when operation was executed against an existing target entity.
   * Returns `false` for missing target entity or empty `ids`.
   */
  appendIds: <K extends GraphBucketKey<TBuckets>>(
    input: GraphRelationIdsWriteInput<TBuckets, K>
  ) => boolean;
  /**
   * Prepend unique ids while preserving deterministic order.
   * Returns `true` only when operation was executed against an existing target entity.
   * Returns `false` for missing target entity or empty `ids`.
   */
  prependIds: <K extends GraphBucketKey<TBuckets>>(
    input: GraphRelationIdsWriteInput<TBuckets, K>
  ) => boolean;
  /**
   * Remove ids from a relation id list.
   * Returns `true` only when operation was executed against an existing target entity.
   * Returns `false` for missing target entity or empty `ids`.
   */
  removeIds: <K extends GraphBucketKey<TBuckets>>(
    input: GraphRelationIdsWriteInput<TBuckets, K>
  ) => boolean;
  /**
   * Replace full relation id list.
   * Returns `true` only when operation was executed against an existing target entity.
   * Returns `false` for missing target entity.
   */
  replaceIds: <K extends GraphBucketKey<TBuckets>>(
    input: GraphRelationIdsWriteInput<TBuckets, K>
  ) => boolean;
};

/**
 * `TResult` (here and on the types below) is the type of a payload's `result`:
 * what `ingest.normalized` accepts and `query.result()` gives back.
 *
 * An adapter derives it from the schema it is bound to. The default,
 * `unknown`, is what the runtime itself is typed with.
 */
export type GraphAdapterRuntime<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  store: AdapterStore;
  entityTypeKeysAtom: Atom<string[]>;
  resultAtom: Atom<TResult | undefined>;
  ingestNormalizedPayload: (
    payload: NormalizedPayload<TBuckets, TResult>
  ) => void;
  selectors: GraphSelectors<TBuckets, TResult>;
};

export type GraphAdapterIngestApi<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  normalized: (payload: NormalizedPayload<TBuckets, TResult>) => void;
};

export type GraphAdapterQueryApi<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  bucket: <K extends GraphBucketKey<TBuckets>>(
    bucketKey: K
  ) => {
    entityRecord: (id: string) => TBuckets[K] | undefined;
    relationIdList: (
      id: string,
      relationPath: BucketRelationPath<TBuckets, K>
    ) => string[];
    idList: () => string[];
  };
  /**
   * The `result` of the most recently ingested payload, or `undefined` when
   * nothing has been ingested yet.
   */
  result: () => TResult | undefined;
};

export type GraphAdapterHandle<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = {
  store: AdapterStore;
  ingest: GraphAdapterIngestApi<TBuckets, TResult>;

  /**
   * Snapshot read API (imperative mode).
   *
   * - Reads plain values from current store state.
   * - Does not create Jotai dependency tracking by itself.
   * - Use in orchestrators/services/mutation helpers.
   *
   * Example (imperative):
   * ```ts
   * const post = adapter.query.bucket('posts').entityRecord(postId);
   * ```
   */
  query: GraphAdapterQueryApi<TBuckets, TResult>;

  /**
   * Reactive read API (tracked mode).
   *
   * - Returns atoms for entity/relation/bucket reads.
   * - Read via Jotai `get(...)` / `useAtomValue(...)` to register dependencies.
   * - Use inside derived atoms / UI subscription paths.
   *
   * Example (reactive):
   * ```ts
   * const postTitleAtom = atom(get => {
   *   const post = get(adapter.selectors.entityAtom('posts', postId));
   *   return post?.title ?? '';
   * });
   * ```
   */
  selectors: GraphSelectors<TBuckets, TResult>;

  /**
   * Entity lifecycle API (imperative mode).
   *
   * - Provides `create/read/update/upsert/remove` for entity records.
   * - `crud.read(...)` is a snapshot read in the same imperative mode as
   *   `query` (not a reactive subscription read).
   * - Use for command-style entity mutations and entity-level existence checks.
   *
   * Example:
   * ```ts
   * const post = adapter.crud.read({ bucketKey: 'posts', id: postId });
   * adapter.crud.upsert({
   *   bucketKey: 'posts',
   *   id: postId,
   *   partial: { title: 'Updated' }
   * });
   * ```
   */
  crud: EntityCrudUtils<TBuckets>;

  /**
   * Relation-id list mutation API (imperative mode).
   *
   * - Mutates relation membership/order with deterministic semantics:
   *   `appendIds`, `prependIds`, `removeIds`, `replaceIds`.
   * - Focused on relation array operations (dedupe/order behavior),
   *   while `crud` focuses on entity record lifecycle.
   *
   * Example:
   * ```ts
   * adapter.relationOps.appendIds({
   *   bucketKey: 'posts',
   *   id: postId,
   *   relationPath: 'comments',
   *   ids: [commentId]
   * });
   * ```
   */
  relationOps: GraphRelationOpsApi<TBuckets>;
  debug: GraphAdapterDebug<TBuckets>;
};

export type GraphAdapterOptions = AdapterOptions;

/**
 * The event passed to `options.onMutation`. A discriminated union: switch on
 * `kind` to reach the fields of one variant.
 */
export type GraphAdapterMutationEvent = AdapterMutationEvent;

export type GraphAdapterStore = AdapterStore;
export type GraphNormalizedPayload<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  TResult = unknown
> = NormalizedPayload<TBuckets, TResult>;
export type GraphRelationOpsPatch<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = GraphRelationIdsInput<TBuckets, K> &
  (
    | {
        kind?: 'patch';
        add?: readonly string[];
        remove?: readonly string[];
      }
    | {
        kind: 'append' | 'prepend' | 'remove' | 'replace';
        ids: readonly string[];
      }
  );

export type GraphRelationOpsPatchByDiff<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = GraphRelationIdsInput<TBuckets, K> & {
  add?: readonly string[];
  remove?: readonly string[];
};
export type GraphDeleteEntityPatch<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = DeleteEntityPatch<TBuckets, K>;
export type GraphEntityMergePatch<
  TBuckets extends GraphBucketMap = GraphBucketMap,
  K extends GraphBucketKey<TBuckets> = GraphBucketKey<TBuckets>
> = EntityMergePatch<TBuckets, K>;
