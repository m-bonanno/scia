import type { Download } from '@scia/contracts';
import { SEPARATOR } from '@scia/contracts/locale';
import { DownloadFailure, DownloadStatus, DownloadWork, WaitCause } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { groupLine, partText } from './group-line.ts';

const MIB = 1024 * 1024;

let next = 0;
const aFile = (overrides: Partial<Download>): Download => {
  next += 1;
  return aDownload({ id: `f${String(next)}`, group: 'g1', totalBytes: 100 * MIB, ...overrides });
};

const completed = (overrides: Partial<Download> = {}) =>
  aFile({
    status: DownloadStatus.Completed,
    downloadedBytes: 100 * MIB,
    bytesPerSecond: 0,
    ...overrides,
  });
const running = (overrides: Partial<Download> = {}) =>
  aFile({
    status: DownloadStatus.Downloading,
    downloadedBytes: 50 * MIB,
    bytesPerSecond: MIB,
    smoothedBytesPerSecond: MIB,
    etaSeconds: 60,
    ...overrides,
  });
const queued = (overrides: Partial<Download> = {}) =>
  aFile({ status: DownloadStatus.Queued, downloadedBytes: 0, bytesPerSecond: 0, ...overrides });
const paused = (overrides: Partial<Download> = {}) =>
  aFile({ status: DownloadStatus.Paused, downloadedBytes: 0, bytesPerSecond: 0, ...overrides });
const failed = (overrides: Partial<Download> = {}) =>
  aFile({
    status: DownloadStatus.Failed,
    downloadedBytes: 0,
    bytesPerSecond: 0,
    failure: DownloadFailure.HttpStatus,
    failureStatus: 404,
    ...overrides,
  });

const lineOf = (files: readonly Download[]) => groupLine(files).parts.map(partText).join(SEPARATOR);

describe('groupLine', () => {
  it('says how many of all are done, and that the rest wait', () => {
    expect(lineOf(Array.from({ length: 80 }, () => queued()))).toBe('0/80 · Queued');
  });

  it('says a file connects before its first byte', () => {
    expect(lineOf([running({ downloadedBytes: 0, totalBytes: null }), queued(), queued()])).toBe(
      '0/3 · Connecting…',
    );
  });

  it('says the page is read, while that is all its files wait for (#817)', () => {
    const connecting = { downloadedBytes: 0, totalBytes: null };
    const reading = { ...connecting, work: DownloadWork.ReadingPage };
    expect(lineOf([running(reading), queued()])).toBe('0/2 · Reading the page…');
    expect(lineOf([running(reading), running(connecting)])).toBe('0/2 · Connecting…');
  });

  it('says that a file is put together in place of the speed, while no other comes (#817)', () => {
    const making = running({
      totalBytes: 5 * MIB,
      downloadedBytes: 5 * MIB,
      bytesPerSecond: 0,
      etaSeconds: null,
      stalled: true,
      work: DownloadWork.MakingFile,
    });
    expect(lineOf([making])).toBe(
      '0/1 · 100% · 5.0\u00a0MB of 5.0\u00a0MB · Putting the file together…',
    );
    expect(lineOf([making, running()])).toMatch(/MB\/s/);
  });

  it('says the service unlocks the files of a group that goes through it', () => {
    const via = 'alldebrid' as const;
    const nothingYet = { downloadedBytes: 0, totalBytes: null, via };
    const unlocking = running({ ...nothingYet, work: DownloadWork.Unlocking });
    expect(lineOf([unlocking, queued({ via })])).toBe('0/2 · Unlocking through AllDebrid…');
    expect(lineOf([running(nothingYet), queued({ via })])).toBe('0/2 · Connecting…');
    // Named once, beside a file that is there.
    expect(lineOf([completed({ via }), unlocking])).toMatch(/B · Unlocking through AllDebrid…$/);
  });

  it('counts the paused and the failed beside a file that connects', () => {
    const line = groupLine([running({ downloadedBytes: 0, totalBytes: null }), paused(), failed()]);
    expect(line.parts.map(partText).join(SEPARATOR)).toBe(
      '0/3 · 1 paused · 1 failed · Connecting…',
    );
    expect(line.parts.map((part) => part.kind)).toEqual(['count', 'text', 'failed', 'text']);
  });

  it('says how far, how fast and how long the whole group is, and the service last', () => {
    const via = 'alldebrid' as const;
    const line = groupLine([completed({ via }), running({ via }), queued({ via })]);
    expect(line.parts.map(partText).join(SEPARATOR)).toMatch(
      /^1\/3 · 50% · 150\sMB of 300\sMB · 1\.0\sMB\/s · 50\ss left · via AllDebrid$/,
    );
    expect(line.parts[0]).toEqual({ kind: 'count', done: 1, of: 3 });
    expect(line.wraps).toBe(false);
  });

  it('counts the paused files of a group that runs', () => {
    expect(lineOf([completed(), running(), paused()])).toMatch(
      /^1\/3 · 1 paused · 50% · 150\sMB of 300\sMB · 1\.0\sMB\/s · 50\ss left$/,
    );
  });

  it('counts the failed files of a group that runs, as a failure', () => {
    const line = groupLine([completed(), running(), failed(), failed()]);
    expect(line.parts.map(partText).join(SEPARATOR)).toMatch(
      /^1\/4 · 2 failed · 37% · 150\sMB of 400\sMB · 1\.0\sMB\/s · 50\ss left$/,
    );
    expect(line.parts[1]).toEqual({ kind: 'failed', text: '2 failed' });
  });

  it('says no time left while nothing is fetched', () => {
    expect(
      lineOf([
        running({ bytesPerSecond: 0, smoothedBytesPerSecond: 0, etaSeconds: null }),
        queued(),
      ]),
    ).toMatch(/^0\/2 · 25% · 50\.0\sMB of 200\sMB · 0\sB\/s$/);
  });

  it('says only what it knows when a size is not known', () => {
    expect(
      lineOf([
        running({
          totalBytes: null,
          downloadedBytes: 10 * MIB,
          timeline: { totalMs: 1000, segments: [] },
        }),
        running({ downloadedBytes: 100 * MIB }),
      ]),
    ).toMatch(/^0\/2 · 110\sMB · 2\.0\sMB\/s$/);
  });

  it('says a group waits when nothing runs and some files are queued, after its exceptions', () => {
    expect(lineOf([completed(), queued(), paused(), failed()])).toBe(
      '1/4 · 1 paused · 1 failed · Queued',
    );
  });

  it('says whom a group waits for, once every queued file of it does (#724)', () => {
    const waiting = queued({ waiting: WaitCause.Service, via: 'alldebrid' });
    expect(lineOf([completed(), waiting, waiting])).toBe(
      '1/3 · AllDebrid is not available · Scia keeps trying',
    );
    expect(lineOf([waiting, queued()])).toBe('0/2 · Queued');
  });

  it('says a group is paused when nothing runs or waits, its failures left to Retry', () => {
    expect(
      lineOf([completed(), paused({ downloadedBytes: 50 * MIB }), paused(), failed()]),
    ).toMatch(/^Paused · 1\/4 · 37% · 150\sMB of 400\sMB$/);
  });

  it('says a paused group only the bytes it has when a size is not known', () => {
    expect(lineOf([completed(), paused({ totalBytes: null, downloadedBytes: 50 * MIB })])).toMatch(
      /^Paused · 1\/2 · 150\sMB$/,
    );
  });

  it('says no bytes of a paused group that never started, as a row of its own (#648)', () => {
    const added = paused({ totalBytes: null, downloadedBytes: 0 });
    expect(lineOf([added, added])).toBe('Paused · 0/2');
  });

  it('says the service of a paused group', () => {
    const via = 'alldebrid' as const;
    expect(lineOf([paused({ via }), completed({ via })])).toMatch(
      /^Paused · 1\/2 · 50% · 100\sMB of 200\sMB · via AllDebrid$/,
    );
  });

  it('says why the one failed file failed, on a line that wraps', () => {
    const line = groupLine([completed(), completed(), failed()]);
    expect(line.parts).toEqual([
      { kind: 'count', done: 2, of: 3 },
      { kind: 'failed', text: '1 failed. The file is no longer at this address.' },
    ]);
    expect(line.wraps).toBe(true);
  });

  // A file's sentence speaks of one file: said of two, it is false.
  it('counts the failed files alone when two or more failed, even for one cause', () => {
    const line = groupLine([completed(), failed(), failed()]);
    expect(line.parts.map(partText).join(SEPARATOR)).toBe('1/3 · 2 failed.');
    expect(line.wraps).toBe(true);
  });

  it('counts the failed files alone when their failures differ', () => {
    const line = groupLine([completed(), failed(), failed({ failureStatus: 403 })]);
    expect(line.parts.map(partText).join(SEPARATOR)).toBe('1/3 · 2 failed.');
    expect(line.wraps).toBe(true);
  });

  it('says every file failed, and why only when one did', () => {
    expect(lineOf([failed()])).toBe('1 failed. The file is no longer at this address.');
    expect(lineOf([failed(), failed()])).toBe('2 failed.');
    expect(lineOf([failed(), failed({ failureStatus: 403 })])).toBe('2 failed.');
  });

  it('says how many files a completed group holds, how much, and through which service', () => {
    const via = 'alldebrid' as const;
    const line = groupLine(Array.from({ length: 3 }, () => completed({ via })));
    expect(line.parts.map(partText).join(SEPARATOR)).toMatch(
      /^3 files · 300\sMB · Completed · via AllDebrid$/,
    );
    expect(line.wraps).toBe(false);
  });

  it('says of how many files Windows will not warn, at the end of the line (#34)', () => {
    expect(lineOf([completed({ unmarked: true }), completed()])).toMatch(
      / · Completed · Windows will not warn about 1 file$/,
    );
  });

  it('names no service the files do not all share, and weighs a stream by its bytes', () => {
    expect(
      lineOf([
        completed({ via: 'alldebrid' }),
        completed({ totalBytes: null, downloadedBytes: 50 * MIB }),
      ]),
    ).toMatch(/^2 files · 150\sMB · Completed$/);
  });

  it('writes its counts with the locale', () => {
    expect(partText({ kind: 'count', done: 1200, of: 3400 })).toBe('1,200/3,400');
  });
});

describe('groupLine time left', () => {
  it('reads the time left from the smoothed speeds of its files, not the shown ones', () => {
    const line = groupLine([
      aFile({
        downloadedBytes: 40 * MIB,
        bytesPerSecond: 10 * MIB,
        smoothedBytesPerSecond: MIB,
        etaSeconds: 60,
      }),
    ]);
    expect(line.parts.map(partText).join(SEPARATOR)).toMatch(/ · 1\smin left$/);
  });

  it('says Stalled when every downloading file is stalled', () => {
    const text = lineOf([
      aFile({ bytesPerSecond: 0, smoothedBytesPerSecond: 0, etaSeconds: null, stalled: true }),
      completed(),
    ]);
    expect(text).toMatch(/Stalled$/);
    expect(text).not.toMatch(/left/);
  });

  it('counts only the bytes left of the downloading files, a waiting file having no speed', () => {
    const alone = lineOf([running()]);
    const timeLeft = alone.split(SEPARATOR).find((part) => part.endsWith(' left'));
    expect(timeLeft).toBeDefined();
    expect(lineOf([running(), queued()]).split(SEPARATOR)).toContain(timeLeft);
  });

  it('shows no time left while a downloading file is still warming up', () => {
    expect(lineOf([aFile({ etaSeconds: null, stalled: false }), completed()])).not.toMatch(/left/);
  });
});
