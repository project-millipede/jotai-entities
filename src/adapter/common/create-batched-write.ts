import { atom, type Getter, type Setter } from 'jotai/vanilla';

/**
 * Creates a reusable function that groups synchronous writes in one Jotai action.
 *
 * An action atom gives an operation a single entry point. Writing to the
 * atom runs a function that can read and update several other atoms.
 * This helper creates the action with `atom(null, write)` and keeps it
 * private. Callers run the action through the returned function.
 *
 * 1. Create once
 *
 *    Each call to `createBatchedWrite` creates one action atom. Reuse the
 *    returned function to run that same action with different arguments.
 *
 * 2. Start a write
 *
 *    From outside an action, pass `store.set` as the first argument.
 *    Each call starts a separate write in that store.
 *
 * 3. Pass the arguments
 *
 *    Jotai supplies `get` and `set` to `write`. The remaining arguments
 *    follow in order. The caller receives the return value of `write`.
 *
 * 4. Compose actions
 *
 *    Inside an action, use the `set` supplied by Jotai. Pass it to any
 *    nested action so all updates share the same write.
 *
 * 5. Read intermediate values
 *
 *    Each `set` updates its atom immediately. A subsequent `get` in the
 *    same action can read the new value, including through a derived atom.
 *
 * 6. Notify subscribers
 *
 *    Subscribe to the data atoms you want to observe. The action atom needs
 *    no subscriber. Jotai waits until the outer synchronous write finishes
 *    before notifying subscribers. A reader that combines several changed
 *    atoms can then see their final values together.
 *
 * @example
 * // Separate writes. The subscriber sees each intermediate change.
 * import { atom, createStore } from 'jotai/vanilla';
 *
 * const store = createStore();
 * const firstAtom = atom(0);
 * const secondAtom = atom(0);
 * const pairAtom = atom(get => [get(firstAtom), get(secondAtom)]);
 *
 * const unsubscribe = store.sub(pairAtom, () => {
 *   console.log('subscriber', store.get(pairAtom));
 * });
 *
 * store.set(firstAtom, 1);
 * store.set(secondAtom, 2);
 *
 * unsubscribe();
 *
 * // Output in order
 * // subscriber [1, 0]
 * // subscriber [1, 2]
 *
 * @example
 * // Batched writes. The action sees each intermediate change.
 * // The subscriber sees the final pair once.
 * import { atom, createStore } from 'jotai/vanilla';
 *
 * const store = createStore();
 * const firstAtom = atom(0);
 * const secondAtom = atom(0);
 * const pairAtom = atom(get => [get(firstAtom), get(secondAtom)]);
 *
 * const updatePair = createBatchedWrite((get, set, a: number, b: number) => {
 *   set(firstAtom, a);
 *   console.log('action', get(pairAtom));
 *
 *   set(secondAtom, b);
 *   console.log('action', get(pairAtom));
 * });
 *
 * const unsubscribe = store.sub(pairAtom, () => {
 *   console.log('subscriber', store.get(pairAtom));
 * });
 *
 * updatePair(store.set, 1, 2);
 *
 * unsubscribe();
 *
 * // Output in order
 * // action     [1, 0]
 * // action     [1, 2]
 * // subscriber [1, 2]
 *
 * @typeParam Args - The ordered tuple of parameters that follow `get` and
 *   `set` in `write`. TypeScript infers their types, including optional and
 *   rest parameters. For `updatePair` above, `Args` is `[a: number, b: number]`.
 *   A callback with no additional parameters gives `[]`.
 *
 * @typeParam Result - The return type of `write`. For `updatePair` above,
 *   `Result` is `void`. If `write` returns a value or a promise, the caller
 *   receives that same value or promise.
 *
 * @param write - The callback Jotai runs each time the action is invoked.
 *   Jotai supplies the current `get` and `set`. Use them to read and update
 *   atoms within the same write. The caller's arguments follow in order.
 *
 * @returns A reusable function with signature `(set: Setter, ...args: Args) => Result`.
 *   Pass `store.set` to start a write or another action's `set` to join its
 *   write. The function forwards `args` to the callback and returns its result.
 *
 * @see {@link https://jotai.org/docs/guides/composing-atoms#action-atoms | Jotai action atoms}
 */
export const createBatchedWrite = <Args extends unknown[], Result>(
  write: (get: Getter, set: Setter, ...args: Args) => Result
) => {
  const actionAtom = atom(null, write);

  return (set: Setter, ...args: Args) => set(actionAtom, ...args);
};
