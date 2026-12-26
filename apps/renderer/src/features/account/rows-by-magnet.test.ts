import type { Magnet } from '@scia/contracts';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { rowsByMagnet } from './rows-by-magnet.ts';

const waiting: Magnet = {
  id: 'm1',
  accountMagnet: 7,
  name: 'Holiday films',
  status: 'fetching',
  totalBytes: null,
  downloadedBytes: 0,
  bytesPerSecond: 0,
  failure: null,
  createdAt: '2026-11-21T12:00:00.000Z',
};

describe('rowsByMagnet', () => {
  it('names the row of a magnet Scia waits for, then of its files: their group, or its one file', () => {
    expect([...rowsByMagnet([], [waiting])]).toEqual([[7, 'magnet:m1']]);
    expect([
      ...rowsByMagnet(
        [
          aDownload({ id: 'a', accountMagnet: 7, group: 'g1' }),
          aDownload({ id: 'b', accountMagnet: 7, group: 'g1' }),
          aDownload({ id: 'c', accountMagnet: 8 }),
        ],
        [],
      ),
    ]).toEqual([
      [7, 'group:g1'],
      [8, 'download:c'],
    ]);
  });

  it('leaves out what is of no magnet of the account', () => {
    expect(rowsByMagnet([aDownload()], [{ ...waiting, accountMagnet: null }]).size).toBe(0);
  });
});
