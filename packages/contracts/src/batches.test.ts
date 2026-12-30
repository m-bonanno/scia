import { describe, expect, it } from 'vitest';
import { inBatches, MAX_URLS_PER_REQUEST } from './batches.ts';

describe('inBatches', () => {
  const links = (count: number) =>
    Array.from({ length: count }, (_, index) => `https://example.com/${String(index)}`);

  it('cuts a list into as many a request as the engine takes in one, in order', () => {
    const all = links(2 * MAX_URLS_PER_REQUEST + 1);

    const batches = inBatches(all);

    expect(batches.map((batch) => batch.length)).toEqual([
      MAX_URLS_PER_REQUEST,
      MAX_URLS_PER_REQUEST,
      1,
    ]);
    expect(batches.flat()).toEqual(all);
  });

  it('makes one request of what fits in one, and none of nothing', () => {
    expect(inBatches(links(MAX_URLS_PER_REQUEST))).toHaveLength(1);
    expect(inBatches([])).toEqual([]);
  });

  it('cuts a list of anything', () => {
    const rows = links(MAX_URLS_PER_REQUEST + 1).map((link) => ({ link }));

    expect(inBatches(rows).map((batch) => batch.at(0)?.link)).toEqual([
      'https://example.com/0',
      `https://example.com/${String(MAX_URLS_PER_REQUEST)}`,
    ]);
  });
});
