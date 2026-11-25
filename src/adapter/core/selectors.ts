import { atom, type Atom } from 'jotai/vanilla';
import {
  ensureEntitySlotAtom,
  ensureOrderAtom,
  ensureEntityRelationSlotAtom,
  type AdapterRegistry
} from '../common/atom-graph-registry';
import { overlayRelations } from '../common/entity-store';
import type { EntityRecord } from '../common/types';
import type { GraphAtomSelectors } from './types';
import { createAtomCache, getOrCreateCachedAtom } from './cache';

/**
 * The path list of an entity that tracks no list, or does not exist.
 *
 * One shared array, so that "no paths" is always the same reference: going
 * from one empty state to another (an entity that is created and gets its
 * lists a moment later) notifies nobody. Frozen, because every reader of an
 * empty path list holds this very array.
 */
const NO_RELATION_PATHS: string[] = [];
Object.freeze(NO_RELATION_PATHS);

/**
 * Builds the selector atoms on top of the registry.
 *
 * 1. The same slice always gives the same atom, and two different slices
 *    never share one. React ties a component's subscription to the atom
 *    object, so this is what lets a component ask for its atom on every
 *    render.
 * 2. Every atom follows its slice from the first read on, also when the
 *    slice does not exist yet.
 * 3. All atoms are derived: a reader can follow them but not write to them.
 * 4. Deliberately not generic. The registry is keyed by plain strings and
 *    stores plain entity records, so that is what these selectors are typed
 *    with. The caller's bucket map is applied to the whole runtime in one
 *    place (`buildGraphRuntime`), not asserted atom by atom in here.
 *
 * @param registry - The registry that finds the atoms the values are kept in.
 * @returns The selectors of one adapter.
 *
 * @example
 * const selectors = createGraphSelectors(registry);
 *
 * selectors.entityAtom('posts', 'p1') === selectors.entityAtom('posts', 'p1');
 * // => true
 */
export const createGraphSelectors = (
  registry: AdapterRegistry
): GraphAtomSelectors => {
  const orderSelectorCache = createAtomCache<string[]>();
  const sizeSelectorCache = createAtomCache<number>();
  const entitySelectorCache = createAtomCache<EntityRecord | undefined>();
  const entityFieldsSelectorCache = createAtomCache<EntityRecord | undefined>();
  const relationPathListSelectorCache = createAtomCache<string[]>();
  const relationIdListSelectorCache = createAtomCache<string[] | undefined>();

  /**
   * The atom of one whole entity record: its fields joined with its lists.
   *
   * 1. `undefined` while the entity does not exist; the record once it does.
   * 2. The record is derived, not stored: the fields and each list are kept
   *    once, in their own atoms, and joined here.
   * 3. It notifies when a field or the ids of a list change, and when the
   *    entity is created or removed. A write that changes several slices of
   *    the entity notifies once.
   *
   * @param entityType - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The atom of the entity, the same one for the same bucket and id.
   *
   * @example
   * store.get(entityAtom('posts', 'p1'));
   * // => { id: 'p1', title: 'Post 1', comments: ['c1'] }
   * store.get(entityAtom('posts', 'missing'));
   * // => undefined
   */
  const entityAtom = (
    entityType: string,
    id: string
  ): Atom<EntityRecord | undefined> => {
    return getOrCreateCachedAtom(
      entitySelectorCache,
      [entityType, id],
      () =>
        atom(get => {
          const fieldsAtom = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!fieldsAtom) {
            return undefined;
          }

          const fields = get(fieldsAtom);
          const listAtoms = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!listAtoms || listAtoms.size === 0) {
            return fields;
          }

          // Joined on every change of a slice. The lists are put in with the
          // very arrays their atoms hold: nothing is copied.
          return overlayRelations(
            fields,
            [...listAtoms].map(([path, listAtom]) => [path, get(listAtom)])
          );
        })
    );
  };

  /**
   * The atom of the fields of one entity: its record without its lists.
   *
   * 1. `undefined` while the entity does not exist; the fields once it does.
   * 2. It notifies when a field changes, and when the entity is created or
   *    removed. A change of the ids in a list notifies nobody here.
   * 3. A component that shows fields only should read this atom, not
   *    `entityAtom`, to stay out of list changes.
   *
   * @param entityType - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The atom of the entity's fields, the same one for the same
   *   bucket and id.
   *
   * @example
   * // stored: posts/p1 = { id: 'p1', title: 'Post 1', comments: ['c1'] }
   * store.get(entityFieldsAtom('posts', 'p1'));
   * // => { id: 'p1', title: 'Post 1' }
   */
  const entityFieldsAtom = (
    entityType: string,
    id: string
  ): Atom<EntityRecord | undefined> => {
    return getOrCreateCachedAtom(
      entityFieldsSelectorCache,
      [entityType, id],
      () =>
        atom(get => {
          const fieldsAtom = get(ensureEntitySlotAtom(registry, entityType, id));

          return fieldsAtom ? get(fieldsAtom) : undefined;
        })
    );
  };

  /**
   * The atom of the ids of one bucket, in the order the entities were added.
   *
   * @param entityType - The bucket.
   * @returns The atom of the bucket's id order; an empty list for a bucket
   *   that holds no entity.
   *
   * @example
   * store.get(orderAtom('posts'));
   * // => ['p1', 'p2']
   */
  const orderAtom = (entityType: string): Atom<string[]> => {
    return getOrCreateCachedAtom(
      orderSelectorCache,
      [entityType],
      () =>
        atom(get => {
          const orderAtom = ensureOrderAtom(registry, entityType);
          return get(orderAtom);
        })
    );
  };

  /**
   * The atom of the number of entities in one bucket.
   *
   * 1. It depends on the bucket's id order from the first read on, so it
   *    follows a bucket that gets its first entity later.
   * 2. It notifies only when the number changes.
   *
   * @param entityType - The bucket.
   * @returns The atom of the bucket's size; `0` for a bucket that holds no
   *   entity.
   *
   * @example
   * const postsSizeAtom = sizeAtom('posts');
   *
   * store.get(postsSizeAtom);   // => 0, no post was stored yet
   * // ... two posts are ingested ...
   * store.get(postsSizeAtom);   // => 2
   */
  const sizeAtom = (entityType: string): Atom<number> => {
    return getOrCreateCachedAtom(
      sizeSelectorCache,
      [entityType],
      () =>
        atom(get => {
          // Always read through the order atom, also while the bucket does
          // not exist yet. Only then does this atom depend on it and follow
          // the bucket when it appears.
          return get(ensureOrderAtom(registry, entityType)).length;
        })
    );
  };

  /**
   * The atom of the paths of the lists an entity tracks.
   *
   * 1. It keeps its array while the set of tracked lists stays the same. A
   *    change of a plain field, or of the ids inside a list, notifies nobody.
   * 2. It notifies when a list is added or dropped, and when the entity is
   *    created or removed.
   * 3. An entity that tracks no list, and an entity that does not exist,
   *    both give the one shared empty list (`NO_RELATION_PATHS`).
   *
   * @param entityType - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @returns The atom of the entity's list paths.
   *
   * @example
   * const pathsAtom = relationPathListAtom('posts', 'p1');
   * const before = store.get(pathsAtom);
   * // => ['comments']
   *
   * // ... the title of posts/p1 changes, a comment id is appended ...
   * store.get(pathsAtom) === before;
   * // => true, and no reader was notified
   */
  const relationPathListAtom = (
    entityType: string,
    id: string
  ): Atom<string[]> => {
    return getOrCreateCachedAtom(
      relationPathListSelectorCache,
      [entityType, id],
      () =>
        atom(get => {
          // Depends on whether the entity exists, not on its record: the
          // slot changes only when the entity is created or removed, so a
          // change of a field does not run this again.
          const entitySlot = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!entitySlot) {
            return NO_RELATION_PATHS;
          }

          // The map is replaced only when a list is added or dropped.
          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!relationMap || relationMap.size === 0) {
            return NO_RELATION_PATHS;
          }

          return [...relationMap.keys()];
        })
    );
  };

  /**
   * The atom of the ids of one list of an entity.
   *
   * 1. `undefined` while the entity does not exist or does not track that
   *    list; the ids once it does.
   * 2. It notifies when the ids of that list change. A change of a plain
   *    field of the entity, or of another list, notifies nobody.
   *
   * @param entityType - The bucket the entity belongs to.
   * @param id - The id of the entity.
   * @param relationPath - The path of the list inside the entity.
   * @returns The atom of the list's ids.
   *
   * @example
   * store.get(relationIdListAtom('posts', 'p1', 'comments'));
   * // => ['c1', 'c2']
   * store.get(relationIdListAtom('posts', 'p1', 'not-a-list'));
   * // => undefined
   */
  const relationIdListAtom = (
    entityType: string,
    id: string,
    relationPath: string
  ): Atom<string[] | undefined> => {
    return getOrCreateCachedAtom(
      relationIdListSelectorCache,
      [entityType, id, relationPath],
      () =>
        atom(get => {
          // Depends on whether the entity exists, not on its record: a
          // change of a field does not run this again.
          const entitySlot = get(ensureEntitySlotAtom(registry, entityType, id));
          if (!entitySlot) {
            return undefined;
          }

          const relationMap = get(
            ensureEntityRelationSlotAtom(registry, entityType, id)
          );
          if (!relationMap) {
            return undefined;
          }

          const relationIds = relationMap.get(relationPath);
          return relationIds ? get(relationIds) : undefined;
        })
    );
  };

  // Derived, so that a reader can follow them but cannot write to them.
  const resultAtom = atom(get => get(registry.rootResultAtom));
  const bucketKeysAtom = atom(get => get(registry.entityTypeKeysAtom));

  return {
    resultAtom,
    bucketKeysAtom,
    orderAtom,
    sizeAtom,
    entityAtom,
    entityFieldsAtom,
    relationPathListAtom,
    relationIdListAtom
  };
};
