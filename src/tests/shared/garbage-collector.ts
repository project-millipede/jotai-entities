import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

/**
 * TEST-ONLY. Runs the engine's garbage collector for real, so that a test
 * can state what is kept in memory and what is given up.
 */

const isCallable = (value: unknown): value is () => void => {
  return typeof value === 'function';
};

/**
 * Switches the engine's `gc` function on and returns it.
 *
 * @returns A function that runs a full garbage collection.
 * @throws {Error} When the engine does not hand the function out.
 */
const exposeGarbageCollector = (): (() => void) => {
  setFlagsFromString('--expose-gc');
  const collect: unknown = runInNewContext('gc');
  if (!isCallable(collect)) {
    throw new Error('The garbage collector could not be exposed.');
  }

  return collect;
};

/**
 * Runs one full garbage collection, synchronously.
 *
 * Use `collectGarbage` unless a test needs to act between the collection and
 * the callbacks that follow it.
 */
export const runGarbageCollector = exposeGarbageCollector();

/**
 * Ends the current task, so that objects last touched in it can be collected
 * and callbacks waiting for a collection can run.
 *
 * @returns A promise that resolves in a later task.
 */
export const nextTask = (): Promise<void> => {
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
};

/**
 * Lets everything that is no longer held be collected.
 *
 * 1. An object stays alive until the end of the task that last touched it
 *    through a weak reference, so each round first ends the current task.
 * 2. Several rounds, because giving one object up can be what frees the
 *    next one.
 *
 * @returns A promise that resolves when the rounds are done.
 *
 * @example
 * const weakRecord = new WeakRef(record);
 * // ... drop every reference to the record ...
 * await collectGarbage();
 * weakRecord.deref();   // => undefined when nothing holds the record
 */
export const collectGarbage = async (): Promise<void> => {
  for (let round = 0; round < 3; round += 1) {
    await nextTask();
    runGarbageCollector();
  }
};
