import { MAX_URLS_PER_REQUEST } from '@scia/contracts';

// As many a request as the engine takes in one.
export function inBatches(items: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let at = 0; at < items.length; at += MAX_URLS_PER_REQUEST) {
    batches.push(items.slice(at, at + MAX_URLS_PER_REQUEST));
  }
  return batches;
}
