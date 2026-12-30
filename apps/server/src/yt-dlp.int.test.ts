import type * as ChildProcesses from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, lstat, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type * as Timers from 'node:timers/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SessionCookie } from '@scia/contracts';
import { PageFailure, TITLE_MOST_CHARS } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageError } from './media-choice.ts';
import {
  holdingFolder,
  recordingLogger,
  scratchFolder,
  silentLogger,
  until,
} from './testing/scratch.ts';
import { isPagePost, type PageMedia, type PagePost } from './page-reader.ts';
import { YtDlp, type YtDlpOptions } from './yt-dlp.ts';

// What a read of one page found: never a post of several, which its own specs ask for.
function one(found: PageMedia | PagePost | undefined): PageMedia | undefined {
  if (found !== undefined && isPagePost(found)) throw new Error('A post of several items.');
  return found;
}

// Every program the adapter starts runs as it would; a spec reads what it was given.
const spawned = vi.hoisted(() => [] as { command: string; env: NodeJS.ProcessEnv | undefined }[]);
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof ChildProcesses>();
  const spawn = ((
    command: string,
    args: readonly string[],
    options: ChildProcesses.SpawnOptions,
  ) => {
    spawned.push({ command, env: options.env });
    return real.spawn(command, args, options);
  }) as typeof real.spawn;
  return { ...real, spawn };
});

// Every wait lasts as it would; a spec reads how long each was asked to.
const waited = vi.hoisted(() => [] as (number | undefined)[]);
vi.mock('node:timers/promises', async (original) => {
  const real = await original<typeof Timers>();
  const setTimeout = ((...given: Parameters<typeof real.setTimeout>) => {
    waited.push(given[0]);
    return real.setTimeout(...given);
  }) as typeof real.setTimeout;
  return { ...real, setTimeout };
});

const FAKE = join(import.meta.dirname, 'testing', 'fake-yt-dlp.mjs');
// What the specs' runs' folders are named with, as a profile's are (`runPrefixOf`).
const PREFIX = 'scia-yt-dlp-spec-';
const HOLDS = 'https://site.example/holds-its-folder';

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('YtDlp against a process that answers as yt-dlp does', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let givenFile: string;
  let tempDir: string;
  const never = new AbortController().signal;

  beforeEach(async () => {
    folder = await scratchFolder();
    givenFile = join(folder.path, 'given.json');
    tempDir = join(folder.path, 'temp');
  });
  afterEach(async () => {
    await folder.remove();
  });

  const reader = (options: Partial<YtDlpOptions> = {}) =>
    new YtDlp({
      command: process.execPath,
      prefix: [FAKE, givenFile],
      timeoutMs: 10_000,
      tempDir,
      runPrefix: PREFIX,
      logger: silentLogger,
      ...options,
    });
  const given = () =>
    JSON.parse(readFileSync(givenFile, 'utf8')) as {
      args: string[];
      env: Record<string, string>;
      pid: number;
      session?: { text: string; mode: number };
      cwd: string;
      certificates?: { text: string; mode: number };
    };
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => undefined,
      (error: unknown) => (error instanceof PageError ? error.failure : error),
    );
  // What a read given up at its limit failed with, the limit on the spec's clock (#165): the
  // adapter's own timers move only once the reader has started, so a loaded machine slower to
  // start it than the limit never ends it before it wrote what it was given. The process, its
  // pipes and the spec's waits run as they do.
  async function givenUpAt(
    limitMs: number,
    read: () => Promise<unknown>,
    started: () => Promise<void> = () => until(() => existsSync(givenFile)),
  ): Promise<unknown> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let settled = false;
      // Set by the read as it settles, while the spec waits.
      const hasSettled = () => settled;
      const failure = failureOf(read()).finally(() => {
        settled = true;
      });
      await started();
      vi.advanceTimersByTime(limitMs);
      // The grace of a reader's output once it is ended, and no more: two seconds of the
      // adapter's time at most, far inside a longer limit.
      for (let step = 0; step < 40 && !hasSettled(); step += 1) {
        vi.advanceTimersByTime(50);
        // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: the reader's grace
        await sleep(50);
      }
      // On the real clock: what is left settles as the reader's process closes.
      await until(hasSettled);
      return await failure;
    } finally {
      vi.useRealTimers();
    }
  }

  it('reads the formats of a page, with what the site calls the video', async () => {
    const media = one(await reader().read('https://site.example/video/1', never));

    expect(media?.title).toBe('A video');
    expect(media?.formats.map((format) => [format.url, format.height, format.protocol])).toEqual([
      ['https://cdn.example/low.mp4', 360, 'https'],
      ['https://cdn.example/high.mp4', 1080, 'https'],
    ]);
    expect(media?.formats[1]?.headers).toEqual({
      'User-Agent': 'Agent/1',
      Referer: 'https://site.example/',
    });
    expect(media?.formats[1]?.hasDrm).toBe(false);
    // The size it asks each request of a format in, when it names one (#421).
    expect(media?.formats.map((format) => format.requestBytes)).toEqual([null, 10485760]);
    expect(media?.formats.map((format) => format.streamQueries)).toEqual([null, null]);
  });

  it('reads what the pieces of a stream and its key are asked with (#872)', async () => {
    const media = one(await reader().read('https://site.example/signed', never));

    expect(media?.formats.map((format) => format.streamQueries)).toEqual([
      { pieces: 'a=1', key: 'a=1' },
      { pieces: 'b=1', key: 'key=1' },
      { pieces: 'page=1', key: 'page=1' },
      { pieces: 'page=1', key: 'page=1' },
    ]);
    // How long the page says its video lasts (#876); one that does not say has none.
    expect(media?.formats[0]?.videoSeconds).toBe(895);
    const unsaid = one(await reader().read('https://site.example/video/1', never));
    expect(unsaid?.formats[0]?.videoSeconds).toBeNull();
  });

  it('takes a page whose one video has no list of formats as that one format', async () => {
    const media = one(await reader().read('https://site.example/one-url', never));

    expect(media?.formats).toEqual([
      expect.objectContaining({
        url: 'https://cdn.example/one.webm',
        ext: 'webm',
        height: 480,
        requestBytes: 2097152,
      }),
    ]);
  });

  it('takes from a site only what a format of a video is: a count of lines, a container of a video, the headers that are the site’s', async () => {
    const media = one(await reader().read('https://site.example/odd', never));
    const byUrl = new Map(media?.formats.map((format) => [format.url, format]));

    expect(byUrl.get('https://cdn.example/negative.mp4')?.height).toBeNull();
    expect(byUrl.get('https://cdn.example/half.mp4')?.height).toBeNull();
    expect(byUrl.get('https://cdn.example/huge.mp4')?.height).toBeNull();
    expect(byUrl.has('https://cdn.example/setup.exe')).toBe(false);
    // yt-dlp's "maybe": it cannot tell, and a video that may be protected is not taken.
    expect(byUrl.get('https://cdn.example/maybe.mp4')?.hasDrm).toBe(true);
    expect(byUrl.get('https://cdn.example/headers.mp4')?.headers).toEqual({
      'User-Agent': 'Agent/1',
    });
    // A request size is a whole count of bytes, 1 MiB at least; anything else is none, and the
    // format is still taken (#421).
    const sizes = Object.fromEntries(
      [...byUrl]
        .filter(([url]) => /size-|options-/.test(url))
        .map(([url, format]) => [url.replace('https://cdn.example/', ''), format.requestBytes]),
    );
    expect(sizes).toEqual({
      'size-text.mp4': null,
      'size-zero.mp4': null,
      'size-negative.mp4': null,
      'size-half.mp4': null,
      'size-small.mp4': null,
      'size-least.mp4': 1048576,
      'size-huge.mp4': null,
      'options-text.mp4': null,
      'options-empty.mp4': null,
    });
  });

  it('reads a sound offered apart from its picture, in a container of sound, with its bitrate and the preference of its language', async () => {
    const media = one(await reader().read('https://site.example/apart', never));
    const byUrl = new Map(media?.formats.map((format) => [format.url, format]));

    expect(byUrl.get('https://cdn.example/sound.m4a')).toMatchObject({
      ext: 'm4a',
      vcodec: 'none',
      acodec: 'mp4a.40.2',
      bitrate: 129.5,
      languagePreference: 10,
    });
    expect(byUrl.get('https://cdn.example/total.m4a')?.bitrate).toBe(48);
    // What no bitrate or preference is, is none.
    expect(byUrl.get('https://cdn.example/odd.m4a')).toMatchObject({
      bitrate: null,
      languagePreference: null,
    });
    // A sound in what is no container of sound is no format.
    expect(byUrl.has('https://cdn.example/sound.exe')).toBe(false);
    expect(byUrl.get('https://cdn.example/picture.mp4')).toMatchObject({
      ext: 'mp4',
      acodec: 'none',
      bitrate: null,
    });
  });

  it('never lets a site be guessed, a restriction be got around, a cookie, a plugin or a setting of this computer be read', async () => {
    await reader().read('https://site.example/video/1', never);

    const { args } = given();
    const valueOf = (option: string) => args[args.indexOf(option) + 1];
    expect(args).toEqual(
      expect.arrayContaining([
        '--dump-single-json',
        '--no-playlist',
        '--ignore-config',
        '--no-cache-dir',
        '--no-cookies',
        '--no-cookies-from-browser',
        '--no-plugin-dirs',
      ]),
    );
    expect(valueOf('--use-extractors')).toBe('default,-generic');
    expect(valueOf('--xff')).toBe('never');
    expect(
      args.some((arg) => arg.startsWith('--cookies') && arg !== '--no-cookies-from-browser'),
    ).toBe(false);
    // The address last, after "--": an address that begins with a dash is not an option.
    expect(args.slice(-2)).toEqual(['--', 'https://site.example/video/1']);
  });

  it('reads no more than the start of a list, and the whole of a post of several items (#652)', async () => {
    const told = async (url: string) => {
      await failureOf(reader().read(url, never));
      return given().args;
    };

    const list = await told('https://site.example/playlist');
    expect(list).toContain('--flat-playlist');
    expect(list[list.indexOf('--playlist-items') + 1]).toBe('1');
    const post = await told('https://www.instagram.com/p/instagram-carousel/');
    expect(post).not.toContain('--flat-playlist');
    expect(post).not.toContain('--playlist-items');
    // A post another site's page hands to its reader: read again, for all its items.
    expect(await reader().read('https://site.example/embeds-a-post', never)).toMatchObject({
      items: [{ id: 'DxAmpleItem1' }, { id: 'DxAmpleItem2' }],
    });
  });

  it('hands yt-dlp nothing of the engine’s environment — not its token — but a folder of its own for its temporary files', async () => {
    process.env.SCIA_API_TOKEN = 'the-engine-token-0000';
    try {
      await reader().read('https://site.example/video/1', never);
    } finally {
      delete process.env.SCIA_API_TOKEN;
    }

    const { env } = given();
    expect(JSON.stringify(env)).not.toContain('the-engine-token-0000');
    expect(Object.keys(env).filter((name) => name.startsWith('SCIA_'))).toEqual([]);
    // Each system's name for it: yt-dlp's builds unpack themselves there before they start.
    expect(env.TEMP?.startsWith(join(tempDir, PREFIX))).toBe(true);
    expect(env.TMP).toBe(env.TEMP);
    expect(env.TMPDIR).toBe(env.TEMP);
  });

  it('removes what yt-dlp unpacked, whether it ended by itself, was stopped or was given up', async () => {
    await reader().read('https://site.example/video/1', never);
    expect(await readdir(tempDir)).toEqual([]);

    await rm(givenFile);
    await givenUpAt(300, () => reader({ timeoutMs: 300 }).read('https://site.example/slow', never));
    expect(await readdir(tempDir)).toEqual([]);

    await rm(givenFile);
    const stopped = new AbortController();
    const reading = reader().read('https://site.example/slow', stopped.signal);
    // Stopped once it has unpacked itself, as a pause in the middle of a read is.
    await until(() => existsSync(givenFile));
    stopped.abort(new Error('paused'));
    await expect(reading).rejects.toThrow('paused');
    expect(await readdir(tempDir)).toEqual([]);
  }, 20_000);

  describe('a reader whose folder is still held once it has ended (#174)', () => {
    const held = () => `${givenFile}.held`;
    // What the stand-in wrote beside its file: the holder to end, or the folder to give back.
    const letGo = async () => {
      if (!existsSync(held())) return;
      const { pid, folder: kept } = JSON.parse(readFileSync(held(), 'utf8')) as {
        pid?: number;
        folder?: string;
      };
      if (pid !== undefined) {
        if (isRunning(pid)) process.kill(pid);
        await until(() => !isRunning(pid));
      }
      if (kept !== undefined && existsSync(kept)) await chmod(kept, 0o755);
    };
    afterEach(letGo);
    const holding = () => until(() => existsSync(held()));

    // The folder stayed, and the log says so once, with no path: the person's account is in it.
    async function stayed(logger: ReturnType<typeof recordingLogger>) {
      expect(await readdir(tempDir)).toHaveLength(1);
      const lines = logger.lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(lines.filter(({ event }) => event === 'yt_dlp_run_not_removed')).toEqual([
        {
          level: 'warn',
          event: 'yt_dlp_run_not_removed',
          error: {
            name: 'Error',
            code: expect.any(String) as unknown,
            syscall: expect.any(String) as unknown,
          },
        },
      ]);
      expect(logger.lines.join('\n')).not.toContain(folder.path);
    }

    it('keeps a read it gave up as a site that is busy, and says in the log that its folder stayed', async () => {
      const logger = recordingLogger();

      expect(
        await givenUpAt(
          1000,
          () => reader({ logger, timeoutMs: 1000 }).read(HOLDS, never),
          holding,
        ),
      ).toBe(PageFailure.SiteBusy);
      await stayed(logger);
    }, 30_000);

    it('keeps what a read answered, and says in the log that its folder stayed', async () => {
      const logger = recordingLogger();
      waited.length = 0;

      const media = one(await reader({ logger }).read(`${HOLDS}?answers`, never));

      expect(media?.formats.length).toBeGreaterThan(0);
      await stayed(logger);
      // A second and a half in all, each wait longer than the one before (#372).
      expect(waited).toEqual([100, 200, 300, 400, 500]);
    }, 30_000);

    it('keeps a read stopped as stopped, and lets its folder go within the wait main gives a quit', async () => {
      const logger = recordingLogger();
      const stopped = new AbortController();
      const reading = reader({ logger }).read(HOLDS, stopped.signal);
      await holding();
      stopped.abort(new Error('paused'));
      const stoppedAt = performance.now();

      await expect(reading).rejects.toThrow('paused');
      // Main stops an engine that has not ended five seconds after a quit (`STOP_LIMIT_MS`), and
      // the quit waits for its reads. `rm`'s own retries took over a minute on Windows.
      expect(performance.now() - stoppedAt).toBeLessThan(5000);
      await stayed(logger);
    }, 30_000);

    it('takes the session out of a folder that stays held (docs/adr/0034)', async () => {
      const session = [
        {
          name: 'sessionid',
          value: 'spec-session-value',
          domain: '.instagram.com',
          path: '/',
          secure: true,
          httpOnly: true,
          hostOnly: false,
          expires: null,
        },
      ];
      await reader().read(`${HOLDS}?answers`, never, session);

      expect(given().session?.text).toContain('spec-session-value');
      const [run] = await readdir(tempDir);
      expect(existsSync(join(tempDir, run ?? '', '_MEI1'))).toBe(true);
      expect(existsSync(join(tempDir, run ?? '', 'cookies.txt'))).toBe(false);
    }, 30_000);

    it('tries its folder again a while: one let go after the first try is removed, and nothing is logged', async () => {
      const logger = recordingLogger();
      const stopped = new AbortController();
      const reading = reader({ logger }).read(HOLDS, stopped.signal);
      await holding();
      const [run] = await readdir(tempDir);
      stopped.abort(new Error('paused'));
      // What the first removal could remove is gone: it has been tried, and the folder stayed.
      await until(() => !existsSync(join(tempDir, run ?? '', 'first-to-go')));
      expect(existsSync(join(tempDir, run ?? ''))).toBe(true);
      // The case itself: held a moment past the first try, as Windows may hold a closed file. Tries
      // made with no wait between them would all be spent by then.
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: past the first try
      await sleep(200);
      await letGo();

      await expect(reading).rejects.toThrow('paused');
      expect(await readdir(tempDir)).toEqual([]);
      expect(logger.lines).toEqual([]);
    }, 30_000);
  });

  describe('the folders of its runs, as the engine starts (#174)', () => {
    const opened = (logger = silentLogger) =>
      YtDlp.open({
        command: process.execPath,
        prefix: [FAKE, givenFile],
        timeoutMs: 10_000,
        tempDir,
        runPrefix: PREFIX,
        logger,
      });
    const unpackedIn = async (run: string) => {
      await mkdir(join(tempDir, run, '_MEI1'), { recursive: true });
      await writeFile(join(tempDir, run, '_MEI1', 'python.dll'), 'unpacked');
    };

    it('removes what its runs before left, and nothing else, and starts when one cannot be removed', async () => {
      const logger = recordingLogger();
      await unpackedIn(`${PREFIX}left`);
      await unpackedIn(`${PREFIX}held`);
      // Another profile's run, and what is not a run of Scia's: never this engine's to remove.
      await unpackedIn('scia-yt-dlp-another-reading');
      await unpackedIn('someone-else');
      const letGo = await holdingFolder(join(tempDir, `${PREFIX}held`, '_MEI1'));
      try {
        const reader = await opened(logger);

        expect((await readdir(tempDir)).sort()).toEqual(
          [`${PREFIX}held`, 'scia-yt-dlp-another-reading', 'someone-else'].sort(),
        );
        const lines = logger.lines.map((line) => JSON.parse(line) as Record<string, unknown>);
        expect(lines.filter(({ event }) => event === 'yt_dlp_run_not_removed')).toEqual([
          {
            level: 'warn',
            event: 'yt_dlp_run_not_removed',
            entry: `${PREFIX}held`,
            error: {
              name: 'Error',
              code: expect.any(String) as unknown,
              syscall: expect.any(String) as unknown,
            },
          },
        ]);
        expect(logger.lines.join('\n')).not.toContain(folder.path);
        expect(await reader.read('https://site.example/video/1', never)).toBeDefined();
      } finally {
        await letGo();
      }
    }, 30_000);

    // On Linux every account writes in the system's temporary folder, and anyone can make an entry
    // of its runs' name there: only a folder this account made is removed (CVE-2022-21658).
    const leftAlone = (logger: ReturnType<typeof recordingLogger>, entry: string) => {
      const lines = logger.lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(lines).toEqual([
        { level: 'warn', event: 'yt_dlp_runs_not_ours', entries: [entry], count: 1 },
      ]);
    };

    it('leaves alone a link named as one of its runs, and what it points to', async () => {
      const logger = recordingLogger();
      const files = join(folder.path, 'the-person’s-files');
      await mkdir(files);
      await writeFile(join(files, 'kept.txt'), 'theirs');
      await mkdir(tempDir);
      await symlink(files, join(tempDir, `${PREFIX}link`), 'junction');

      await opened(logger);

      expect((await lstat(join(tempDir, `${PREFIX}link`))).isSymbolicLink()).toBe(true);
      expect(await readdir(files)).toEqual(['kept.txt']);
      leftAlone(logger, `${PREFIX}link`);
    });

    it('says in one line all that it left alone, and names a few (#372)', async () => {
      const logger = recordingLogger();
      const files = join(folder.path, 'the-person’s-files');
      await mkdir(files);
      await mkdir(tempDir);
      for (let n = 1; n <= 7; n += 1) {
        await symlink(files, join(tempDir, `${PREFIX}${String(n)}`), 'junction');
      }

      await opened(logger);

      expect(logger.lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toEqual([
        {
          level: 'warn',
          event: 'yt_dlp_runs_not_ours',
          entries: [1, 2, 3, 4, 5].map((n) => `${PREFIX}${String(n)}`),
          count: 7,
        },
      ]);
    });

    it.runIf(process.getuid !== undefined)(
      'leaves alone a folder of its runs’ name that another account made',
      async () => {
        const logger = recordingLogger();
        await unpackedIn(`${PREFIX}theirs`);
        const account = process.getuid?.() ?? 0;
        vi.spyOn(process as Required<typeof process>, 'getuid').mockReturnValue(account + 1);
        try {
          await opened(logger);
        } finally {
          vi.restoreAllMocks();
        }

        expect(await readdir(tempDir)).toEqual([`${PREFIX}theirs`]);
        leftAlone(logger, `${PREFIX}theirs`);
      },
    );

    it('starts with no temporary folder yet, and makes it at the first read', async () => {
      const reader = await opened();

      expect(existsSync(tempDir)).toBe(false);
      expect(await reader.read('https://site.example/video/1', never)).toBeDefined();
      expect(await readdir(tempDir)).toEqual([]);
    });
  });

  it('answers nothing for a page of a site it does not know, so that the page is fetched as it stands', async () => {
    expect(await reader().read('https://other.example/unknown', never)).toBeUndefined();
    expect(await reader().read('https://other.example/unsupported', never)).toBeUndefined();
  });

  it('answers nothing for a page of a site it knows that plays no video, in yt-dlp’s own words, so that it is fetched as it stands', async () => {
    expect(await reader().read('https://archive.example/book', never)).toBeUndefined();
    expect(await reader().read('https://site.example/no-formats', never)).toBeUndefined();
    expect(await reader().read('https://site.example/audio', never)).toBeUndefined();
    expect(await reader().read('https://site.example/sound-only', never)).toBeUndefined();
  });

  it('takes a container of sound whose codec of picture the site names for a video, not for sound alone', async () => {
    expect(await failureOf(reader().read('https://site.example/picture-in-sound', never))).toBe(
      PageFailure.FormatUnsupported,
    );
  });

  it('reads a container however the site spells it', async () => {
    const media = one(await reader().read('https://site.example/capitals', never));
    expect(media?.formats.map((format) => format.ext)).toEqual(['mp4']);
    expect(await reader().read('https://site.example/mp3-in-capitals', never)).toBeUndefined();
  });

  it('never takes a video it cannot name the container of for a page with no video', async () => {
    expect(await failureOf(reader().read('https://site.example/other-container', never))).toBe(
      PageFailure.FormatUnsupported,
    );
    expect(await failureOf(reader().read('https://site.example/no-format-at-all', never))).toBe(
      PageFailure.Unreadable,
    );
  });

  it('says the title of a page it refuses, when it had read one', async () => {
    const titleOf = (url: string) =>
      reader()
        .read(url, never)
        .then(
          () => 'taken',
          (error: unknown) => (error instanceof PageError ? error.title : error),
        );

    expect(await titleOf('https://site.example/other-container')).toBe('Elsewhere');
    expect(await titleOf('https://site.example/no-format-at-all')).toBe('Empty');
    expect(await titleOf('https://site.example/playlist')).toBe('Many');
    // A post, by what names it: its caption's first line, or its user.
    const post = 'https://www.instagram.com/p';
    expect(await titleOf(`${post}/instagram-picture-odd/`)).toBe('Sunset over the bay 🌅');
    // Refused by yt-dlp itself, which gave none.
    expect(await titleOf('https://site.example/drm')).toBeUndefined();
  });

  it('says why a video of a site it knows is not downloaded', async () => {
    expect(await failureOf(reader().read('https://site.example/drm', never))).toBe(PageFailure.Drm);
    // Private or paid for before signed in: neither is shown by signing in alone.
    for (const path of [
      'private',
      'youtube-private',
      'youtube-members',
      'bilibili-supporters',
      'subscribers',
      'subscription',
      'tiktok-private',
      'instagram-followers',
      'removed',
      'geo',
    ]) {
      expect(await failureOf(reader().read(`https://site.example/${path}`, never)), path).toBe(
        PageFailure.VideoUnavailable,
      );
    }
    expect(await failureOf(reader().read('https://site.example/playlist', never))).toBe(
      PageFailure.Playlist,
    );
    expect(await failureOf(reader().read('https://site.example/other', never))).toBe(
      PageFailure.Unreadable,
    );
    expect(await failureOf(reader().read('https://site.example/garbage', never))).toBe(
      PageFailure.Unreadable,
    );
    expect(await failureOf(reader().read('https://site.example/crash', never))).toBe(
      PageFailure.Unreadable,
    );
  });

  it('says so of a page its site shows only to a signed-in person (#208)', async () => {
    for (const path of [
      'tiktok-login',
      'tiktok-classified',
      'instagram-empty',
      'instagram-restricted',
      'instagram-audience',
      'youtube-age',
      'password-site',
    ]) {
      expect(await failureOf(reader().read(`https://site.example/${path}`, never)), path).toBe(
        PageFailure.SignIn,
      );
    }
  });

  it('keeps the site’s own words for the log, without the page they name', async () => {
    const causeOf = async (path: string) => {
      const error: unknown = await reader()
        .read(`https://site.example/${path}`, never)
        .catch((reason: unknown) => reason);
      return error instanceof Error ? error.cause : error;
    };
    const audience = await causeOf('instagram-audience');
    expect(audience).toMatch(/^This content isn't available to everyone/);
    expect(String(audience).length).toBeLessThanOrEqual(300);
    for (const path of ['tiktok-login', 'youtube-bot', 'geo', 'other', 'garbage']) {
      const said = await causeOf(path);
      expect(said, path).toEqual(expect.any(String));
      expect(said, path).not.toMatch(/https?:|^ERROR|^\[/);
    }
  });

  it('says which refusals a session may mend, and never one of a robot, a place or a removal', async () => {
    const mendable = async (path: string) => {
      const error: unknown = await reader()
        .read(`https://site.example/${path}`, never)
        .catch((reason: unknown) => reason);
      return error instanceof PageError ? error.mendable : error;
    };
    for (const path of [
      'tiktok-login',
      'tiktok-classified',
      'tiktok-private',
      'instagram-empty',
      'instagram-followers',
      'instagram-restricted',
      'instagram-audience',
      'instagram-rate',
    ]) {
      expect(await mendable(path), path).toBe(true);
    }
    for (const path of ['youtube-bot', 'youtube-captcha', 'drm', 'removed', 'geo', 'other']) {
      expect(await mendable(path), path).toBe(false);
    }
  });

  // What yt-dlp answers for `/answers`, and with a session for `/answers-signed-in`.
  const answers = (answer: unknown) =>
    writeFile(`${givenFile}.answer`, typeof answer === 'string' ? answer : JSON.stringify(answer));
  const formatNamed = (name: string, overrides: Record<string, unknown> = {}) => ({
    url: `https://cdn.example/${name}.mp4`,
    ext: 'mp4',
    protocol: 'https',
    vcodec: 'avc1',
    acodec: 'mp4a',
    ...overrides,
  });

  describe("a visitor's cookies (#882)", () => {
    const PAGE = 'https://site.example/answers';
    const COOKIES =
      'domand_bid=spec-bid-0000; Domain=.nicovideo.jp; Path=/; Secure; Expires=4102444800; ' +
      'nicosid=spec-sid.0000; Domain=.nicovideo.jp; Path=/; Expires=4102444800';
    const namesOf = (media: PageMedia | undefined) =>
      media?.formats.map(({ cookies }) => cookies?.map(({ name }) => name));

    it('reads those a format names, each with where it goes', async () => {
      await answers({ title: 'Signed', formats: [formatNamed('one', { cookies: COOKIES })] });

      const [format] = one(await reader().read(PAGE, never))?.formats ?? [];

      expect(format?.cookies).toEqual([
        {
          name: 'domand_bid',
          value: 'spec-bid-0000',
          domain: '.nicovideo.jp',
          path: '/',
          secure: true,
          hostOnly: false,
          expires: 4102444800,
        },
        expect.objectContaining({ name: 'nicosid', value: 'spec-sid.0000', secure: false }),
      ]);
    });

    it('keeps a format whose cookies cannot be read, with none', async () => {
      const odd = [7, '', 'a=spec-0000; Path=/', 'a=spec\r\n0000; Domain=.cdn.example; Path=/'];
      await answers({
        title: 'Odd',
        formats: [
          ...odd.map((cookies, at) => formatNamed(String(at), { cookies })),
          formatNamed('unsaid'),
        ],
      });

      expect(namesOf(one(await reader().read(PAGE, never)))).toEqual([[], [], [], [], []]);
    });

    it('reads those of a page with no list of formats', async () => {
      await answers({ title: 'One', ...formatNamed('one', { cookies: COOKIES }) });

      expect(namesOf(one(await reader().read(PAGE, never)))).toEqual([['domand_bid', 'nicosid']]);
    });

    it('says none of them of a page it cannot read, in an error or in the log', async () => {
      const logger = recordingLogger();
      await answers(
        '{"cookies": "spec-visitor-name=spec-visitor-value; Domain=.cdn.example; Path=/',
      );

      const error: unknown = await reader({ logger })
        .read(PAGE, never)
        .catch((reason: unknown) => reason);

      expect(error).toMatchObject({ failure: PageFailure.Unreadable, cause: 'SyntaxError' });
      const { message, stack } = error as Error;
      expect(JSON.stringify([message, stack, logger.lines])).not.toMatch(
        /spec-visitor-(name|value)/,
      );
    });
  });

  describe('a read with the session of its site (docs/adr/0034)', () => {
    // Made up: no account anywhere has it.
    const SECRET = 'spec-session-value';
    const session: SessionCookie[] = [
      {
        name: 'sessionid',
        value: SECRET,
        domain: '.instagram.com',
        path: '/',
        secure: true,
        httpOnly: true,
        hostOnly: false,
        expires: 1_900_000_000.75,
      },
      {
        name: 'mid',
        value: '',
        domain: 'www.instagram.com',
        path: '/p',
        secure: false,
        httpOnly: false,
        hostOnly: true,
        expires: null,
      },
    ];
    const PAGE = 'https://site.example/account-only';

    it('hands it to yt-dlp in a file of that read, this account’s alone, gone once it ends', async () => {
      expect(one(await reader().read(PAGE, never, session))?.title).toBe('A video');

      const { args, session: handed } = given();
      expect(handed?.text).toBe(
        '# Netscape HTTP Cookie File\n' +
          `#HttpOnly_.instagram.com\tTRUE\t/\tTRUE\t1900000000\tsessionid\t${SECRET}\n` +
          'www.instagram.com\tFALSE\t/p\tFALSE\t0\tmid\t\n',
      );
      if (process.platform !== 'win32') expect(handed?.mode).toBe(0o600);
      expect(args).not.toContain('--no-cookies');
      expect(args).toContain('--no-cookies-from-browser');
      expect(args.join(' ')).not.toContain(SECRET);
      expect(args[args.indexOf('--cookies') + 1]).toContain(PREFIX);
      expect(await readdir(tempDir)).toEqual([]);
    });

    it('leaves none behind when it is refused, given up or stopped', async () => {
      expect(await failureOf(reader().read(`${PAGE}?then=refused`, never, session))).toBe(
        PageFailure.SignIn,
      );
      expect(await readdir(tempDir)).toEqual([]);

      await rm(givenFile);
      expect(
        await givenUpAt(10_000, () => reader().read(`${PAGE}?then=hang`, never, session)),
      ).toBe(PageFailure.SiteBusy);
      expect(await readdir(tempDir)).toEqual([]);

      await rm(givenFile);
      const stopped = new AbortController();
      const reading = reader().read(`${PAGE}?then=hang`, stopped.signal, session);
      await until(() => existsSync(givenFile));
      stopped.abort(new Error('paused'));
      await expect(reading).rejects.toThrow('paused');
      expect(await readdir(tempDir)).toEqual([]);
    }, 20_000);

    it("takes no cookie of a format, which are the session's own (#882)", async () => {
      const cookies = `sessionid=${SECRET}; Domain=.cdn.example; Path=/; Secure`;
      const signedIn = 'https://site.example/answers-signed-in';
      const item = { title: 'Theirs', formats: [formatNamed('one', { cookies })] };

      await answers(item);
      const media = one(await reader().read(signedIn, never, session));
      expect(media?.formats.map((format) => format.cookies)).toEqual([[]]);

      await answers({
        _type: 'playlist',
        extractor_key: 'Instagram',
        entries: [item, { ...item, ...formatNamed('two', { cookies }), formats: undefined }],
      });
      const post = await reader().read(signedIn, never, session);
      const items = post !== undefined && isPagePost(post) ? post.items : [];
      expect(
        items.map((each) => 'media' in each && each.media.formats.map((format) => format.cookies)),
      ).toEqual([[[]], [[]]]);
    });

    it('says nothing of what yt-dlp printed, which may hold it', async () => {
      const error: unknown = await reader()
        .read(`${PAGE}?then=quoted`, never, session)
        .catch((reason: unknown) => reason);

      expect(error).toMatchObject({ failure: PageFailure.Unreadable });
      expect((error as Error).cause).toBe('SyntaxError');
    });

    it('keeps none of its words of a refusal', async () => {
      const error: unknown = await reader()
        .read('https://site.example/instagram-audience', never, session)
        .catch((reason: unknown) => reason);

      expect(error).toMatchObject({ failure: PageFailure.SignIn });
      expect((error as Error).cause).toBeUndefined();
    });
  });

  it('says so of a site that takes Scia for a robot, whatever hint follows (#639)', async () => {
    for (const path of ['youtube-bot', 'youtube-captcha', 'peekvids-bot']) {
      expect(await failureOf(reader().read(`https://site.example/${path}`, never)), path).toBe(
        PageFailure.Robot,
      );
    }
    expect(await failureOf(reader().read('https://site.example/about-recaptcha-gone', never))).toBe(
      PageFailure.VideoUnavailable,
    );
  });

  describe('a post of a site whose post may be a picture (#451)', () => {
    const POST = 'https://www.instagram.com/p';

    it('tells yt-dlp to give a post with no format, and no other page', async () => {
      await reader().read(`${POST}/instagram-picture/`, never);
      expect(given().args).toContain('--ignore-no-formats-error');
      expect(given().args.slice(-2)).toEqual(['--', `${POST}/instagram-picture/`]);

      await reader().read('https://site.example/video/1', never);
      expect(given().args).not.toContain('--ignore-no-formats-error');
    });

    it('takes the picture of a post, at its largest, named after its caption’s first line', async () => {
      const found = one(await reader().read(`${POST}/instagram-picture/`, never));

      expect(found?.title).toBe('Sunset over the bay 🌅');
      expect(found?.formats).toEqual([
        expect.objectContaining({
          url: 'https://scontent.example/v/t51/photo_n.jpg?stp=dst-jpg_e35_full',
          protocol: 'https',
          ext: 'jpg',
          height: null,
          hasDrm: false,
          headers: { Referer: 'https://www.instagram.com/' },
        }),
      ]);
    });

    it('names a post with no caption after its user, and one with neither by its title', async () => {
      const titleOf = async (path: string) =>
        (await reader().read(`${POST}/${path}/`, never))?.title;
      expect(await titleOf('instagram-picture-uncaptioned')).toBe('Post by someone');
      expect(await titleOf('instagram-picture-blank')).toBe('Post by someone');
      expect(await titleOf('instagram-picture-nameless')).toBe('Video by someone');
    });

    it('names a page of any other site as its site calls it, never by its description', async () => {
      expect((await reader().read('https://site.example/video/1', never))?.title).toBe('A video');
    });

    it('takes a picture over http or https only', async () => {
      expect(
        one(await reader().read(`${POST}/instagram-picture-plain/`, never))?.formats[0],
      ).toMatchObject({ url: 'http://scontent.example/v/t51/photo_n.jpg', protocol: 'http' });
      for (const path of ['instagram-picture-data', 'instagram-picture-garbled']) {
        expect(await failureOf(reader().read(`${POST}/${path}/`, never)), path).toBe(
          PageFailure.Unreadable,
        );
      }
    });

    it('reads a video post as a video, named after its caption, and never takes its cover', async () => {
      const found = one(await reader().read(`${POST}/instagram-video/`, never));

      expect(found?.title).toBe('Dancing with the class');
      expect(found?.formats.map((format) => format.ext)).not.toContain('jpg');
      expect(found?.formats.map((format) => format.url)).toContain('https://cdn.example/3.mp4');
    });

    it('takes a video for silent only where every format of a site that says so has no sound (#875)', async () => {
      const silences = async (url: string) =>
        one(await reader().read(url, never))?.formats.map(({ isSilent }) => isSilent);

      expect(await silences(`${POST}/instagram-silent-video/`)).toEqual([true]);
      expect(new Set(await silences(`${POST}/instagram-video/`))).toEqual(new Set([false]));
      expect(await silences('https://site.example/sound-not-listed')).toEqual([false]);
    });

    it('says why a post gives no picture it can take', async () => {
      expect(await failureOf(reader().read(`${POST}/instagram-picture-odd/`, never))).toBe(
        PageFailure.FormatUnsupported,
      );
      expect(await failureOf(reader().read(`${POST}/instagram-picture-silent/`, never))).toBe(
        PageFailure.Unreadable,
      );
      // A video post given without its video, at an address that can only be a video's, a reel's:
      // never its cover in its place.
      expect(
        await failureOf(reader().read('https://www.instagram.com/reel/instagram-picture/', never)),
      ).toBe(PageFailure.Unreadable);
    });

    it('never takes the thumbnail of a page of another site', async () => {
      expect(await failureOf(reader().read('https://site.example/thumbnail-alone', never))).toBe(
        PageFailure.Unreadable,
      );
    });

    it('still says a post shown only to signed-in people is one, told the same', async () => {
      expect(await failureOf(reader().read(`${POST}/instagram-empty/`, never))).toBe(
        PageFailure.SignIn,
      );
      expect(given().args).toContain('--ignore-no-formats-error');
    });

    it('reads a post of several items into its items, each with its place, and fails one alone', async () => {
      const found = await reader().read(`${POST}/instagram-carousel/`, never);

      expect(found).toEqual({
        title: 'Golden hour 🌄',
        items: [
          {
            id: 'DxAmpleItem1',
            place: 1,
            media: {
              title: 'Golden hour 🌄',
              formats: [
                expect.objectContaining({
                  url: 'https://scontent.example/v/t51/one_n.jpg?stp=dst-jpg_e35_full',
                  ext: 'jpg',
                  headers: { Referer: 'https://www.instagram.com/' },
                }),
              ],
            },
          },
          {
            id: 'DxAmpleItem2',
            place: 2,
            media: {
              title: 'Golden hour 🌄',
              formats: [
                expect.objectContaining({ url: 'https://cdn.example/two.mp4', ext: 'mp4' }),
              ],
            },
          },
          { id: 'DxAmpleItem3', place: 3, failure: PageFailure.FormatUnsupported },
        ],
      });
    });

    it('reads an item that says less than it should by its place in the list, and fails one it cannot take alone', async () => {
      const found = await reader().read(`${POST}/instagram-list-of-odd-items/`, never);

      expect(found).toMatchObject({
        items: [
          { id: '1', place: 1, failure: PageFailure.Unreadable },
          { id: '2', place: 2, media: { formats: [expect.objectContaining({ ext: 'jpg' })] } },
          { id: 'DxAmpleItem3', place: 3 },
          { id: 'DxAmpleItem4', place: 4, failure: PageFailure.Unreadable },
        ],
      });
      expect(await failureOf(reader().read(`${POST}/instagram-list-empty/`, never))).toBe(
        PageFailure.Unreadable,
      );
    });

    it('reads a list of Instagram that is no post as a list, at its read and at its title', async () => {
      expect(await failureOf(reader().read(`${POST}/instagram-profile/`, never))).toBe(
        PageFailure.Playlist,
      );
      expect(await failureOf(reader().readTitle(`${POST}/instagram-profile/`, never))).toBe(
        PageFailure.Playlist,
      );
      for (const path of ['instagram-two-lines', 'instagram-last-line-no-object']) {
        expect(await failureOf(reader().readTitle(`${POST}/${path}/`, never)), path).toBe(
          PageFailure.Playlist,
        );
      }
    });

    it('names the ready row of a post of several items after the post', async () => {
      expect(await reader().readTitle(`${POST}/instagram-carousel/`, never)).toBe('Golden hour 🌄');
      // A list of any other site is still no one video.
      expect(await failureOf(reader().readTitle('https://site.example/playlist', never))).toBe(
        PageFailure.Playlist,
      );
    });

    it('names the ready row of a post as its read does', async () => {
      expect(await reader().readTitle(`${POST}/instagram-picture/`, never)).toBe(
        'Sunset over the bay 🌅',
      );
      expect(given().args).toContain('--ignore-no-formats-error');
      expect(await reader().readTitle(`${POST}/instagram-picture-uncaptioned/`, never)).toBe(
        'Post by someone',
      );
      expect(await reader().readTitle(`${POST}/instagram-video/`, never)).toBe(
        'Dancing with the class',
      );
    });
  });

  it('tells a site that is busy from a video that cannot be played', async () => {
    // A rate limit is waited out, though its words name a login page.
    for (const path of ['busy', 'too-many', 'instagram-rate']) {
      expect(await failureOf(reader().read(`https://site.example/${path}`, never)), path).toBe(
        PageFailure.SiteBusy,
      );
    }
  });

  it.each([
    ['crash', {}, PageFailure.Unreadable],
    ['anything', { command: join(import.meta.dirname, 'no-such-reader') }, PageFailure.Unreadable],
    ['slow', { timeoutMs: 700 }, PageFailure.SiteBusy],
  ])('says that it learnt nothing of the page: %s (#869)', async (path, options, failure) => {
    await expect(reader(options).read(`https://site.example/${path}`, never)).rejects.toMatchObject(
      {
        failure,
        saidNothing: true,
      },
    );
  });

  it('says that the site answered, where it did (#869)', async () => {
    for (const path of ['blocked', 'warned', 'busy', 'too-many']) {
      await expect(
        reader().read(`https://site.example/${path}`, never),
        path,
      ).rejects.toMatchObject({ saidNothing: false });
    }
    await expect(reader().read('https://site.example/blocked', never)).rejects.toMatchObject({
      failure: PageFailure.Unreadable,
      cause: expect.stringContaining('Request is blocked by server (412)') as unknown,
    });
  });

  it('reads the error yt-dlp stopped with, not its warnings', async () => {
    expect(await failureOf(reader().read('https://site.example/warned', never))).toBe(
      PageFailure.Unreadable,
    );
  });

  it('gives up, and ends, a reader that says nothing in time', async () => {
    expect(
      await givenUpAt(300, () =>
        reader({ timeoutMs: 300 }).read('https://site.example/slow', never),
      ),
    ).toBe(PageFailure.SiteBusy);
    expect(isRunning(given().pid)).toBe(false);
  });

  it('gives up, and ends, a reader that says far too much', async () => {
    expect(
      await failureOf(reader({ mostOutputBytes: 1000 }).read('https://site.example/flood', never)),
    ).toBe(PageFailure.Unreadable);
    expect(isRunning(given().pid)).toBe(false);
  });

  it('stops a read told to stop before its reader has started', async () => {
    const stopped = new AbortController();
    const reading = reader().read('https://site.example/slow', stopped.signal);
    stopped.abort(new Error('paused'));

    const startedAt = Date.now();
    await expect(reading).rejects.toThrow('paused');
    expect(Date.now() - startedAt).toBeLessThan(3000);
  });

  it('says a reader that cannot be started could not read the page', async () => {
    const missing = new YtDlp({
      command: join(folder.path, 'no-such-program.exe'),
      timeoutMs: 5000,
      tempDir,
      runPrefix: PREFIX,
      logger: silentLogger,
    });
    expect(await failureOf(missing.read('https://site.example/video/1', never))).toBe(
      PageFailure.Unreadable,
    );
  });

  it('runs at each read the program named then: a build taken meanwhile reads the next page', async () => {
    let command = process.execPath;
    const updated = reader({ command: () => command });
    expect((await updated.read('https://site.example/video/1', never))?.title).toBe('A video');

    command = join(folder.path, 'the-build-taken-since.exe');
    expect(await failureOf(updated.read('https://site.example/video/1', never))).toBe(
      PageFailure.Unreadable,
    );
  });

  it.each([
    ['is not there', ['quarantined.exe']],
    // Refused at once, by a throw: as Windows refuses a file an antivirus holds.
    ['is refused at once', ['held.exe', 'yt-dlp']],
  ])('reads with the program named next when the one it ran %s (#126)', async (_how, path) => {
    await writeFile(join(folder.path, 'held.exe'), '');
    const quarantined = join(folder.path, ...path);
    let command = quarantined;
    const failed: string[] = [];
    const updated = reader({
      command: () => command,
      onNotStarted: (path) => {
        failed.push(path);
        command = process.execPath;
      },
    });

    expect((await updated.read('https://site.example/video/1', never))?.title).toBe('A video');
    expect(failed).toEqual([quarantined]);
  });

  describe('given the certificates the computer trusts (#938)', () => {
    const LIST = 'the certificates of both';
    const isOneOf = (args: readonly string[]) =>
      args.filter((arg, index) => args[index - 1] === '--compat-options' && arg === 'no-certifi');

    it.each([
      ['a page', (ytDlp: YtDlp) => ytDlp.read('https://site.example/video/1', never)],
      ['a title', (ytDlp: YtDlp) => ytDlp.readTitle('https://site.example/video/1', never)],
    ])('reads %s with them alone, from its own folder, and leaves nothing', async (_what, ask) => {
      const asked: string[] = [];

      await ask(
        reader({
          certificates: (command) => {
            asked.push(command);
            return Promise.resolve(LIST);
          },
        }),
      );

      const { args, env, cwd, certificates } = given();
      expect(isOneOf(args)).toHaveLength(1);
      expect(args.indexOf('no-certifi')).toBeLessThan(args.indexOf('--'));
      // By its name alone: yt-dlp opens no path with letters outside Windows' code page.
      expect(env.SSL_CERT_FILE).toBe('certificates.pem');
      expect(cwd).toBe(env.TEMP);
      expect(certificates?.text).toBe(LIST);
      if (process.platform !== 'win32') expect(certificates?.mode).toBe(0o600);
      expect(asked).toEqual([process.execPath]);
      expect(await readdir(tempDir)).toEqual([]);
    });

    it.each([
      ['has none', { certificates: () => Promise.resolve(undefined) }],
      ['is told of none', {}],
    ])('is told and given what it always was where the computer %s', async (_how, options) => {
      await reader(options).read('https://site.example/video/1', never);

      const { args, env, cwd } = given();
      expect(args).not.toContain('--compat-options');
      expect(Object.keys(env)).not.toContain('SSL_CERT_FILE');
      expect(cwd).toBe(process.cwd());
    });

    it('is given the list of the program that runs, the next one too', async () => {
      const gone = join(folder.path, 'quarantined.exe');
      let command = gone;
      const updated = reader({
        command: () => command,
        onNotStarted: () => {
          command = process.execPath;
        },
        certificates: (program) => Promise.resolve(`of ${program}`),
      });

      await updated.read('https://site.example/video/1', never);

      expect(given().certificates?.text).toBe(`of ${process.execPath}`);
    });
  });

  it('blames no program for a link too long to be given to one (#126)', async () => {
    const failed: string[] = [];
    const updated = reader({ onNotStarted: (path) => failed.push(path) });
    const link = `https://site.example/video/${'a'.repeat(3_000_000)}`;

    await expect(updated.read(link, never)).rejects.toThrow('could not be started');
    expect(failed).toEqual([]);
  });

  it('stops reading when it is told to, with the reason it was given, and ends the reader', async () => {
    const stopped = new AbortController();
    const reading = reader().read('https://site.example/slow', stopped.signal);
    await until(() => existsSync(givenFile));
    stopped.abort(new Error('paused'));

    const startedAt = Date.now();
    await expect(reading).rejects.toThrow('paused');
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(isRunning(given().pid)).toBe(false);
  });

  describe('the title of a page alone, for a ready row (#285)', () => {
    it('asks yt-dlp for the title alone, with everything it is always told and nothing of the engine’s', async () => {
      vi.stubEnv('SCIA_API_TOKEN', 'the-engine-token-0000');
      try {
        expect(await reader().readTitle('https://site.example/video/1', never)).toBe('A video');
      } finally {
        vi.unstubAllEnvs();
      }

      const { args, env } = given();
      const valueOf = (option: string) => args[args.indexOf(option) + 1];
      expect(args).toEqual(
        expect.arrayContaining([
          '--no-playlist',
          '--flat-playlist',
          '--ignore-config',
          '--no-cache-dir',
          '--no-cookies',
          '--no-cookies-from-browser',
          '--no-plugin-dirs',
        ]),
      );
      // Printed, not dumped: the title on a line, and none of the page's formats.
      expect(valueOf('--print')).toBe('%(title)j');
      expect(args).not.toContain('--dump-single-json');
      expect(valueOf('--use-extractors')).toBe('default,-generic');
      expect(valueOf('--xff')).toBe('never');
      expect(
        args.some((arg) => arg.startsWith('--cookies') && arg !== '--no-cookies-from-browser'),
      ).toBe(false);
      expect(args.slice(-2)).toEqual(['--', 'https://site.example/video/1']);
      expect(JSON.stringify(env)).not.toContain('the-engine-token-0000');
      expect(env.TEMP?.startsWith(join(tempDir, PREFIX))).toBe(true);
      expect(await readdir(tempDir)).toEqual([]);
    });

    it('reads a title past ASCII as yt-dlp escapes it', async () => {
      expect(await reader().readTitle('https://site.example/far-title', never)).toBe(
        String.fromCodePoint(0xc9, 0x20, 0x6771, 0x4eac, 0x20, 0x1f3ac),
      );
    });

    it('makes a title one line of text, cut to the most a row shows', async () => {
      const title = await reader().readTitle('https://site.example/long-title', never);

      expect(title).toHaveLength(TITLE_MOST_CHARS);
      expect(title?.startsWith('<b>Long</b> trip trip')).toBe(true);
      // No line break, no control character: one line of text.
      expect(title).not.toMatch(/[\r\n]/);
      expect(title).not.toContain(String.fromCharCode(7));
    });

    it('takes the title yt-dlp makes for a video its site names not', async () => {
      expect(await reader().readTitle('https://site.example/no-title', never)).toBe(
        'example video #v1',
      );
    });

    it('answers no title for a page of a site it does not know, a page that says nothing, or a list', async () => {
      expect(await reader().readTitle('https://other.example/unknown', never)).toBeUndefined();
      expect(await reader().readTitle('https://site.example/says-nothing', never)).toBeUndefined();
      expect(await failureOf(reader().readTitle('https://site.example/playlist', never))).toBe(
        PageFailure.Playlist,
      );
    });

    it('asks of a list no more than the two titles that say it is one (#659)', async () => {
      await failureOf(reader().readTitle('https://site.example/playlist', never));
      const { args } = given();
      expect(args[args.indexOf('--playlist-items') + 1]).toBe('1:2');

      // A post's own line, the last, comes after every item of it.
      await reader().readTitle('https://www.instagram.com/p/instagram-carousel/', never);
      expect(given().args).not.toContain('--playlist-items');
    });

    it('says why a site would not give the title', async () => {
      expect(await failureOf(reader().readTitle('https://site.example/private', never))).toBe(
        PageFailure.VideoUnavailable,
      );
      expect(await failureOf(reader().readTitle('https://site.example/tiktok-login', never))).toBe(
        PageFailure.SignIn,
      );
      expect(await failureOf(reader().readTitle('https://site.example/garbage', never))).toBe(
        PageFailure.Unreadable,
      );
      expect(await failureOf(reader().readTitle('https://site.example/number-title', never))).toBe(
        PageFailure.Unreadable,
      );
    });

    it('gives a title the time of a page read, not less (#399)', async () => {
      // Only the adapter's own timers are the spec's: the process, its pipes and the waits of the
      // spec run as they do.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        let outcome: unknown = 'reading';
        const reading = reader({ timeoutMs: 90_000 })
          .readTitle('https://site.example/slow', never)
          .then(
            () => 'answered',
            (error: unknown) => (error instanceof PageError ? error.failure : error),
          )
          .then((settled) => {
            outcome = settled;
          });
        await until(() => existsSync(givenFile));

        // Its last two seconds as a reader's grace takes them: a title given up sooner has had the
        // time to end, and to say so, before the limit.
        vi.advanceTimersByTime(87_999);
        for (let step = 0; step < 40; step += 1) {
          vi.advanceTimersByTime(50);
          // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: the reader's grace
          await sleep(100);
        }
        expect(isRunning(given().pid)).toBe(true);
        expect(outcome).toBe('reading');

        vi.advanceTimersByTime(1);
        // The grace of a reader's output once it is ended, and no more: two seconds of the
        // adapter's time at most, far inside a longer limit.
        for (let step = 0; step < 40 && outcome === 'reading'; step += 1) {
          vi.advanceTimersByTime(50);
          // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: the reader's grace
          await sleep(100);
        }
        expect(outcome).toBe(PageFailure.SiteBusy);
        await reading;
      } finally {
        vi.useRealTimers();
      }
    }, 20_000);

    it('gives up, and ends, a reader that says nothing in the time of a page read', async () => {
      expect(
        await givenUpAt(300, () =>
          reader({ timeoutMs: 300 }).readTitle('https://site.example/slow', never),
        ),
      ).toBe(PageFailure.SiteBusy);
      expect(isRunning(given().pid)).toBe(false);
    });

    it('gives up, and ends, a reader whose title runs on past what a title can be', async () => {
      expect(await failureOf(reader().readTitle('https://site.example/title-flood', never))).toBe(
        PageFailure.Unreadable,
      );
      expect(isRunning(given().pid)).toBe(false);
    });

    it('stops reading the title when it is told to, and ends the reader', async () => {
      const stopped = new AbortController();
      const reading = reader().readTitle('https://site.example/slow', stopped.signal);
      await until(() => existsSync(givenFile));
      stopped.abort(new Error('started'));

      await expect(reading).rejects.toThrow('started');
      expect(isRunning(given().pid)).toBe(false);
      expect(await readdir(tempDir)).toEqual([]);
    });
  });

  describe('a reader whose second process holds its output, as yt-dlp’s Windows build runs (#170)', () => {
    const holderPid = () => Number(readFileSync(`${givenFile}.holder`, 'utf8'));
    let holders: number[] = [];
    afterEach(() => {
      vi.unstubAllEnvs();
      for (const pid of holders) {
        if (isRunning(pid)) process.kill(pid);
      }
      holders = [];
    });
    const started = async () => {
      await until(() => existsSync(`${givenFile}.holder`));
      holders.push(holderPid());
    };

    it('stops when told to, and ends the second process with the first', async () => {
      const stopped = new AbortController();
      const reading = reader().read('https://site.example/two-processes', stopped.signal);
      await started();
      stopped.abort(new Error('paused'));

      const startedAt = Date.now();
      await expect(reading).rejects.toThrow('paused');
      expect(Date.now() - startedAt).toBeLessThan(5000);
      expect(isRunning(given().pid)).toBe(false);
      await until(() => !isRunning(holderPid()));
      expect(await readdir(tempDir)).toEqual([]);
    });

    it('gives up in time, and ends the second process with the first', async () => {
      expect(
        await givenUpAt(
          1000,
          () => reader({ timeoutMs: 1000 }).read('https://site.example/two-processes', never),
          started,
        ),
      ).toBe(PageFailure.SiteBusy);
      await until(() => !isRunning(holderPid()));
    });

    it('stops when told to also while a process it cannot reach still holds its output', async () => {
      const stopped = new AbortController();
      const reading = reader().read('https://site.example/orphaned-holder', stopped.signal);
      await started();
      stopped.abort(new Error('paused'));

      const startedAt = Date.now();
      await expect(reading).rejects.toThrow('paused');
      expect(Date.now() - startedAt).toBeLessThan(5000);
      expect(await readdir(tempDir)).toEqual([]);
    });

    it.runIf(process.platform === 'win32')(
      'hands taskkill nothing of the engine’s environment — not its token',
      async () => {
        const stopped = new AbortController();
        spawned.length = 0;
        vi.stubEnv('SCIA_API_TOKEN', 'the-engine-token-0000');
        const reading = reader().read('https://site.example/two-processes', stopped.signal);
        await started();
        stopped.abort(new Error('paused'));
        await expect(reading).rejects.toThrow('paused');

        const taskkill = spawned.filter(({ command }) => /taskkill\.exe$/i.test(command));
        expect(taskkill).toHaveLength(1);
        expect(JSON.stringify(taskkill[0]?.env)).not.toContain('the-engine-token-0000');
        expect(Object.keys(taskkill[0]?.env ?? {})).toEqual(['SystemRoot']);
      },
    );

    it.runIf(process.platform === 'win32')(
      'stops the reader as it can when taskkill cannot be started',
      async () => {
        const stopped = new AbortController();
        const reading = reader().read('https://site.example/two-processes', stopped.signal);
        await started();
        // Only now, after yt-dlp started with its own: taskkill is looked for at the stop.
        vi.stubEnv('SystemRoot', join(folder.path, 'no-windows-here'));
        stopped.abort(new Error('paused'));

        const startedAt = Date.now();
        await expect(reading).rejects.toThrow('paused');
        expect(Date.now() - startedAt).toBeLessThan(5000);
        expect(isRunning(given().pid)).toBe(false);
      },
    );

    it.runIf(process.platform === 'win32')(
      'stops the reader as it can, and runs no taskkill, where Windows does not say its own folder (#267)',
      async () => {
        const stopped = new AbortController();
        const reading = reader().read('https://site.example/two-processes', stopped.signal);
        await started();
        spawned.length = 0;
        vi.stubEnv('SystemRoot', undefined);
        stopped.abort(new Error('paused'));

        await expect(reading).rejects.toThrow('paused');
        expect(spawned).toEqual([]);
        expect(isRunning(given().pid)).toBe(false);
      },
    );

    it('gives up in time a reader whose first process ended by itself and left the second holding its output', async () => {
      const firstGone = async () => {
        await started();
        await until(() => !isRunning(given().pid));
      };
      expect(
        await givenUpAt(
          1000,
          () => reader({ timeoutMs: 1000 }).read('https://site.example/first-gone', never),
          firstGone,
        ),
      ).toBe(PageFailure.SiteBusy);
    });
  });
});
