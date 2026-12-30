import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryVault } from './key-vault.ts';
import { pageReaderOf } from './main.ts';
import { SessionReader } from './session-reader.ts';
import { SiteSessions } from './site-sessions.ts';
import { holdingFolder, recordingLogger, scratchFolder } from './testing/scratch.ts';
import { runPrefixOf } from './yt-dlp.ts';

const FAKE = join(import.meta.dirname, 'testing', 'fake-yt-dlp.mjs');

describe('the reader of pages, as the engine starts it', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  beforeEach(async () => {
    folder = await scratchFolder();
  });
  afterEach(async () => {
    await folder.remove();
  });

  // What a run of yt-dlp left in the temporary folder.
  const leftIn = async (tempDir: string, run: string) => {
    await mkdir(join(tempDir, run, '_MEI1'), { recursive: true });
    await writeFile(join(tempDir, run, '_MEI1', 'python.dll'), 'unpacked');
  };

  it('clears what its own runs left, never another profile’s, and logs what it cannot (#174)', async () => {
    const tempDir = join(folder.path, 'temp');
    const dataDir = join(folder.path, 'profile', 'engine');
    const ours = runPrefixOf(dataDir);
    const theirs = runPrefixOf(join(folder.path, 'another', 'engine'));
    await leftIn(tempDir, `${ours}left`);
    await leftIn(tempDir, `${ours}held`);
    await leftIn(tempDir, `${theirs}reading`);
    const logger = recordingLogger();
    const letGo = await holdingFolder(join(tempDir, `${ours}held`, '_MEI1'));
    try {
      const { pageReader } = await pageReaderOf(
        {
          ytDlp: FAKE,
          ytDlpUpdates: undefined,
          ytDlpReleases: 'http://127.0.0.1:9/',
          tempDir,
          dataDir,
          version: '0.0.0',
        },
        logger,
        await SiteSessions.open({ vault: new MemoryVault(), code: 'a-code', logger }),
      );

      // Without it, a session handed over would be kept and never used.
      expect(pageReader).toBeInstanceOf(SessionReader);
      expect((await readdir(tempDir)).sort()).toEqual([`${ours}held`, `${theirs}reading`].sort());
      expect(logger.lines.map((line) => (JSON.parse(line) as { event: string }).event)).toEqual([
        'yt_dlp_run_not_removed',
      ]);
    } finally {
      await letGo();
    }
  }, 30_000);

  // Node stands for yt-dlp, and holds no list of certificates: the read asked for it.
  it.each([
    ['joined to the program’s', ['a certificate'], 1],
    ['nothing where there are none', [], 0],
  ])(
    'gives yt-dlp the certificates the computer trusts, %s (#938)',
    async (_what, computer, said) => {
      const logger = recordingLogger();
      const { pageReader } = await pageReaderOf(
        {
          ytDlp: process.execPath,
          ytDlpUpdates: undefined,
          ytDlpReleases: 'http://127.0.0.1:9/',
          tempDir: join(folder.path, 'temp'),
          dataDir: join(folder.path, 'engine'),
          version: '0.0.0',
        },
        logger,
        await SiteSessions.open({ vault: new MemoryVault(), code: 'a-code', logger }),
        computer,
      );

      await pageReader!
        .read('https://site.example/', new AbortController().signal)
        .catch(() => undefined);

      expect(
        logger.lines.filter((line) => line.includes('yt_dlp_certificates_unread')),
      ).toHaveLength(said);
    },
  );

  it('reads pages with the build it ships when the updater cannot be opened (#126)', async () => {
    const dataDir = join(folder.path, 'engine');
    await mkdir(dataDir);
    await writeFile(join(dataDir, 'yt-dlp'), 'a file where its folder goes');
    const logger = recordingLogger();

    const { pageReader, updates } = await pageReaderOf(
      {
        ytDlp: FAKE,
        ytDlpUpdates: { version: '2026.10.26', asset: 'yt-dlp' },
        ytDlpReleases: 'http://127.0.0.1:9/',
        tempDir: join(folder.path, 'temp'),
        dataDir,
        version: '0.0.0',
      },
      logger,
      await SiteSessions.open({ vault: new MemoryVault(), code: 'a-code', logger }),
    );

    expect(updates).toBeUndefined();
    expect(pageReader).toBeInstanceOf(SessionReader);
  });
});
