import { useEffect } from 'react';

const BASE_TITLE = document.title;

// Shows a count in the browser tab, e.g. "(2) Avaya Support Assistant", so
// new messages are noticed even while another tab is in front.
export function useTitleCount(count: number) {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) ${BASE_TITLE}` : BASE_TITLE;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [count]);
}

// Compares the latest values with the ones seen last time and returns the
// keys that went up. The first time, nothing counts as new.
export function findIncreases<K>(
  seen: Map<K, number>,
  latest: Iterable<[K, number]>
): K[] {
  const first = seen.size === 0;
  const increased: K[] = [];
  for (const [key, value] of latest) {
    const before = seen.get(key);
    if (!first && before !== undefined && value > before) increased.push(key);
    seen.set(key, value);
  }
  return increased;
}
