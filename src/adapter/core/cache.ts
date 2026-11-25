import type { Atom } from 'jotai/vanilla';

/**
 * Remembers one atom per slice, so that asking twice for the same slice gives
 * the same atom.
 *
 * 1. A slice is named by its parts, in order: bucket key, then id, then
 *    relation path, as far as the selector needs them.
 * 2. The parts are never joined into one string. Each part selects one level
 *    of nested maps, so parts that merely read the same when written one
 *    after the other (`'a::b', 'c'` and `'a', 'b::c'`) lead to different
 *    atoms, whatever characters they contain.
 * 3. One node holds the atom of the slice its parts lead to, and the nodes of
 *    the slices one part further.
 *
 * @example
 * // After entityAtom('posts', 'p1') and entityAtom('posts', 'p2'):
 * // root
 * // └─ 'posts'
 * //    ├─ 'p1'  → atom of posts/p1
 * //    └─ 'p2'  → atom of posts/p2
 */
export type AtomCache<Value> = {
  atom: Atom<Value> | undefined;
  children: Map<string, AtomCache<Value>>;
};

/**
 * Creates an empty atom cache.
 *
 * @returns A cache that remembers no atom yet.
 *
 * @example
 * const entityAtoms = createAtomCache<EntityRecord | undefined>();
 */
export const createAtomCache = <Value>(): AtomCache<Value> => {
  return {
    atom: undefined,
    children: new Map<string, AtomCache<Value>>()
  };
};

/**
 * Returns the atom remembered for a slice, creating it on the first request.
 *
 * 1. The same parts always give the same atom: `create` runs once per slice.
 * 2. Different parts never give the same atom (see `AtomCache`).
 *
 * @param cache - The cache of one selector.
 * @param parts - The parts that name the slice, in order.
 * @param create - Builds the atom when the slice is asked for the first time.
 * @returns The atom of the slice.
 *
 * @example
 * const first = getOrCreateCachedAtom(cache, ['posts', 'p1'], createAtom);
 * const second = getOrCreateCachedAtom(cache, ['posts', 'p1'], createAtom);
 *
 * first === second;   // => true, createAtom ran once
 */
export const getOrCreateCachedAtom = <Value>(
  cache: AtomCache<Value>,
  parts: readonly string[],
  create: () => Atom<Value>
): Atom<Value> => {
  let node = cache;

  for (const part of parts) {
    let child = node.children.get(part);
    if (!child) {
      child = createAtomCache<Value>();
      node.children.set(part, child);
    }

    node = child;
  }

  node.atom ??= create();

  return node.atom;
};
