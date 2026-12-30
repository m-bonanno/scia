export const MAX_URLS_PER_REQUEST = 200;

// Links or magnets, as many a request as the engine takes in one.
export function inBatches<T>(items: readonly T[]): T[][] {
  const batches: T[][] = [];
  for (let at = 0; at < items.length; at += MAX_URLS_PER_REQUEST) {
    batches.push(items.slice(at, at + MAX_URLS_PER_REQUEST));
  }
  return batches;
}
