import { expect, test, vi } from 'vitest';
import { atom, createStore } from 'jotai/vanilla';
import { createBatchedWrite } from '../../../adapter/common/create-batched-write';

test('createBatchedWrite publishes only the final pair', ({ onTestFinished }) => {
  const store = createStore();
  const firstAtom = atom(0);
  const secondAtom = atom(0);
  const pairAtom = atom(get => [get(firstAtom), get(secondAtom)]);

  const updatePair = createBatchedWrite((get, set, a: number, b: number) => {
    set(firstAtom, a);
    const intermediate = get(pairAtom);

    set(secondAtom, b);
    return [intermediate, get(pairAtom)];
  });

  const onPairChange = vi.fn<(pair: number[]) => void>();
  const unsubscribe = store.sub(pairAtom, () => onPairChange(store.get(pairAtom)));
  onTestFinished(unsubscribe);

  expect(updatePair(store.set, 1, 2)).toEqual([
    [1, 0],
    [1, 2]
  ]);
  expect(onPairChange).toHaveBeenCalledExactlyOnceWith([1, 2]);
});
