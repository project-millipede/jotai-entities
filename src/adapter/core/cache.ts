import type { Atom } from 'jotai/vanilla';

/**
 * One level of an atom cache: the atom of the slice its parts lead to, and
 * the nodes of the slices one part further.
 *
 * The atom is held through a `WeakRef`, so the cache alone never keeps an
 * atom alive.
 */
type AtomCacheNode<Value> = {
  atomRef: WeakRef<Atom<Value>> | undefined;
  children: Map<string, AtomCacheNode<Value>>;
};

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
 * 3. An atom is remembered weakly. As long as somebody holds it (a variable,
 *    a subscriber in the store, another atom that reads it), asking again
 *    gives that same atom. Once nobody does, it is given up, together with
 *    the last value it computed, and its entry is removed.
 * 4. Giving an atom up can never show stale data: the cache holds no data,
 *    and an atom that is asked for again is created anew and reads the store
 *    like the first one did.
 *
 * @example
 * // After entityAtom('posts', 'p1') and entityAtom('posts', 'p2'), both held:
 * // root
 * // └─ 'posts'
 * //    ├─ 'p1'  → weak reference to the atom of posts/p1
 * //    └─ 'p2'  → weak reference to the atom of posts/p2
 * //
 * // Once nobody holds the atom of posts/p2 any more:
 * // root
 * // └─ 'posts'
 * //    └─ 'p1'  → weak reference to the atom of posts/p1
 */
export type AtomCache<Value> = {
  root: AtomCacheNode<Value>;
  /** Told when an atom was given up, with the parts of its slice. */
  givenUp: FinalizationRegistry<readonly string[]>;
};

const createAtomCacheNode = <Value>(): AtomCacheNode<Value> => {
  return {
    atomRef: undefined,
    children: new Map<string, AtomCacheNode<Value>>()
  };
};

/**
 * Removes the entry of an atom that was given up, and every level above it
 * that is left empty.
 *
 * 1. The entry is only cleared when its atom is really gone. If the slice
 *    was asked for again in the meantime, the entry holds a new atom and
 *    stays.
 * 2. A level is removed when it holds no atom and no further level, so the
 *    cache does not keep a path for every id it has ever seen.
 *
 * @param root - The root of the cache.
 * @param parts - The parts of the slice whose atom was given up.
 * @returns Nothing.
 *
 * @example
 * // root └─ 'posts' └─ 'p1' → (atom given up)
 * forgetGivenUpAtom(root, ['posts', 'p1']);
 * // root has no children left: 'p1' went, and 'posts' with it.
 */
const forgetGivenUpAtom = <Value>(
  root: AtomCacheNode<Value>,
  parts: readonly string[]
): void => {
  // The nodes along the path, each with the part that leads to it.
  const path: Array<{
    parent: AtomCacheNode<Value>;
    part: string;
    node: AtomCacheNode<Value>;
  }> = [];
  let parent = root;

  for (const part of parts) {
    const node = parent.children.get(part);
    if (!node) {
      return;
    }

    path.push({ parent, part, node });
    parent = node;
  }

  const leaf = path.at(-1);
  if (!leaf || leaf.node.atomRef?.deref() !== undefined) {
    return;
  }

  leaf.node.atomRef = undefined;

  // From the leaf upwards: drop every level that is empty now.
  for (const step of [...path].reverse()) {
    if (step.node.atomRef !== undefined || step.node.children.size > 0) {
      return;
    }

    step.parent.children.delete(step.part);
  }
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
  const root = createAtomCacheNode<Value>();

  return {
    root,
    givenUp: new FinalizationRegistry<readonly string[]>(parts => {
      forgetGivenUpAtom(root, parts);
    })
  };
};

/**
 * Returns the atom remembered for a slice, creating it on the first request.
 *
 * 1. The same parts give the same atom for as long as somebody holds it:
 *    `create` does not run again while the atom is alive.
 * 2. Different parts never give the same atom (see `AtomCache`).
 * 3. An atom that was given up is created anew on the next request.
 *
 * @param cache - The cache of one selector.
 * @param parts - The parts that name the slice, in order.
 * @param create - Builds the atom when the slice has no living atom.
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
  let node = cache.root;

  for (const part of parts) {
    let child = node.children.get(part);
    if (!child) {
      child = createAtomCacheNode<Value>();
      node.children.set(part, child);
    }

    node = child;
  }

  const remembered = node.atomRef?.deref();
  if (remembered) {
    return remembered;
  }

  const created = create();
  node.atomRef = new WeakRef(created);
  cache.givenUp.register(created, [...parts]);

  return created;
};
