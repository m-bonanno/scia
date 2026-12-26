import type { AccountMagnet } from '@scia/contracts';
import { describe, expect, it } from 'vitest';
import { accountMagnetLine } from './account-magnet-line.ts';

const MIB = 1024 * 1024;
const ready: AccountMagnet = {
  id: 7,
  name: 'Holiday films',
  stage: 'ready',
  totalBytes: 24 * MIB,
  downloadedBytes: 24 * MIB,
  bytesPerSecond: 0,
  addedAt: '2026-11-21T12:00:00.000Z',
};

// Its group says where the service is with it: the line does not say it again.
describe('accountMagnetLine', () => {
  it('says how large a ready magnet is', () => {
    expect(accountMagnetLine(ready)).toMatch(/^24\.0\sMB$/);
    expect(accountMagnetLine({ ...ready, totalBytes: null })).toBe('Size not known');
  });

  it('says how far AllDebrid is with one it fetches, and how fast; no size before it knows one', () => {
    const fetching = { ...ready, stage: 'fetching' as const, downloadedBytes: 12 * MIB };
    expect(accountMagnetLine({ ...fetching, bytesPerSecond: MIB })).toMatch(
      /^50\s?% · 12\.0\sMB of 24\.0\sMB · 1\.0\sMB\/s$/,
    );
    expect(accountMagnetLine({ ...fetching, totalBytes: null, downloadedBytes: 0 })).toBe(
      'Size not known yet',
    );
  });

  it('says AllDebrid gave no files for one that failed there, as a failed pasted magnet says', () => {
    expect(accountMagnetLine({ ...ready, stage: 'failed' })).toBe('AllDebrid gave no files for it');
  });
});
