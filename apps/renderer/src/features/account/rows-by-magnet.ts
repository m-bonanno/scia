import type { Download, Magnet } from '@scia/contracts';
import { rowKeyOf } from '@/features/downloads/row-place.ts';

// The row of Scia's list that a magnet of the account is in, by the service's id of it: its own
// while Scia waits for its files, then theirs.
export function rowsByMagnet(
  downloads: readonly Download[],
  magnets: readonly Magnet[],
): ReadonlyMap<number, string> {
  const rows = new Map<number, string>();
  for (const { id, group, accountMagnet } of downloads) {
    if (accountMagnet === null) continue;
    rows.set(accountMagnet, group === null ? rowKeyOf('download', id) : rowKeyOf('group', group));
  }
  for (const { id, accountMagnet } of magnets) {
    if (accountMagnet !== null) rows.set(accountMagnet, rowKeyOf('magnet', id));
  }
  return rows;
}
