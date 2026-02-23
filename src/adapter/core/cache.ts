import type { Atom } from 'jotai/vanilla';

export const createCacheKey = (...parts: string[]): string => {
  return parts.join('::');
};

export const getOrCreateCachedAtom = <Value>(
  cache: Map<string, Atom<Value>>,
  key: string,
  create: () => Atom<Value>
): Atom<Value> => {
  const existing = cache.get(key);
  if (existing) {
    return existing;
  }

  const created = create();
  cache.set(key, created);
  return created;
};
