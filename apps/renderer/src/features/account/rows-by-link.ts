import type { Download } from '@scia/contracts';
import { rowKeyOf } from '@/features/downloads/row-place.ts';

// The row of Scia's list that a link was added as. One that opened into several files is not found:
// its files are known by links of their own.
export function rowsByLink(downloads: readonly Download[]): ReadonlyMap<string, string> {
  return new Map(
    downloads.map(({ id, url, group }) => [
      url,
      group === null ? rowKeyOf('download', id) : rowKeyOf('group', group),
    ]),
  );
}
