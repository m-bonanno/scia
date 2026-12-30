import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { type AddressInfo, createServer } from 'node:net';
import { join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT_TAKEN_EXIT_CODE } from '@scia/contracts';
import { PageFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeFailure } from './logger.ts';
import { PageError } from './media-choice.ts';
import { runProgram } from './sparse-file.ts';
import { scratchFolder } from './testing/scratch.ts';

// A folder named as a person's account is, so that a line that names it is caught (#341).
const ACCOUNT = 'Ada Lovelace';
const RUN = { timeout: 5000, windowsHide: true, env: {} };

describe('describeFailure', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;

  beforeEach(async () => {
    folder = await scratchFolder();
  });
  afterEach(async () => {
    await folder.remove();
  });

  // The engine's own entry, run by Node as main runs it, with an environment built from nothing,
  // and ended well inside the spec's time should it ever start instead of failing.
  function entryRun(
    env: Record<string, string>,
    ...flags: string[]
  ): Promise<{ code: unknown; stdout: string; stderr: string }> {
    const entry = fileURLToPath(new URL('./entry.ts', import.meta.url));
    const system =
      process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot };
    return new Promise((done) => {
      execFile(
        process.execPath,
        [...flags, entry],
        { env: { ...system, ...env }, timeout: 10_000 },
        (error, stdout, stderr) => {
          done({ code: error === null ? 0 : error.code, stdout, stderr });
        },
      );
    });
  }

  async function failureOf(work: () => Promise<unknown>): Promise<unknown> {
    try {
      await work();
    } catch (error) {
      return error;
    }
    throw new Error('The work did not fail.');
  }

  it("says a file's failure by the system's code, never by the path its message names (#341)", async () => {
    const missing = join(folder.path, ACCOUNT, 'state.json.tmp');
    const error = await failureOf(() => rename(missing, join(folder.path, 'state.json')));

    const described = describeFailure(error);

    expect(JSON.stringify(described)).not.toContain(ACCOUNT);
    expect(described).toEqual({ name: 'Error', code: 'ENOENT', syscall: 'rename' });
  });

  it("says a program's failure by its exit and its signal, never by the command its message names (#267)", async () => {
    const error = await failureOf(() =>
      runProgram(process.execPath, ['-e', 'process.exit(3)', join(folder.path, ACCOUNT)], RUN),
    );

    const described = describeFailure(error);

    expect(JSON.stringify(described)).not.toContain(ACCOUNT);
    expect(described).toEqual({ name: 'Error', code: 3, killed: false, signal: null });
  });

  it('says a program that could not be started by the call alone, never by the path it names', async () => {
    const error = await failureOf(() => runProgram(join(folder.path, ACCOUNT, 'yt-dlp'), [], RUN));

    const described = describeFailure(error);

    expect(JSON.stringify(described)).not.toContain(ACCOUNT);
    expect(described).toEqual({ name: 'Error', code: 'ENOENT', syscall: 'spawn' });
  });

  it("says an error of Scia's that copies a system's message by its cause alone (#361)", async () => {
    const missing = join(folder.path, ACCOUNT, 'state.json');
    const cause = (await failureOf(() => readFile(missing))) as Error;

    const described = describeFailure(
      new PageError(PageFailure.Unreadable, cause.message, { cause }),
    );

    expect(JSON.stringify(described)).not.toContain(ACCOUNT);
    expect(described).toEqual({
      name: 'PageError',
      cause: { name: 'Error', code: 'ENOENT', syscall: 'open' },
    });
  });

  it("keeps the words of an error of Scia's that copies another of its own", () => {
    const cause = new PageError(PageFailure.Unreadable, 'The sound has no frames.');

    expect(describeFailure(new PageError(PageFailure.NotJoined, cause.message, { cause }))).toEqual(
      {
        name: 'PageError',
        message: 'The sound has no frames.',
        cause: { name: 'PageError', message: 'The sound has no frames.' },
      },
    );
  });

  it.each([
    ['an error nobody caught', 'throw error;'],
    ['a promise nobody caught', 'void Promise.reject(error);'],
  ])('writes %s without the path it names, and exits with 1 (#361)', async (_what, fails) => {
    const stack = [
      `Error: ${ACCOUNT}`,
      `    at reads (${posix.join('/home', ACCOUNT, 'server.cjs')}:12:3)`,
      `    at ${win32.join('C:', `${ACCOUNT} (work)`, 'server.cjs')}:4:5`,
    ].join('\n');
    const crash = `setTimeout(() => {
      const error = Object.assign(new Error('cannot read ${ACCOUNT}'), { code: 'ERR_MADE_UP' });
      error.stack = ${JSON.stringify(stack)};
      ${fails}
    }, 300);`;
    const { code, stderr } = await entryRun(
      {
        SCIA_API_TOKEN: 'a-token-made-up-for-this-spec',
        SCIA_PORT: '0',
        SCIA_DATA_DIR: join(folder.path, 'profile'),
        SCIA_DOWNLOAD_DIR: join(folder.path, 'downloads'),
      },
      '--import',
      `data:text/javascript,${encodeURIComponent(crash)}`,
    );

    expect(code).toBe(1);
    expect(stderr).not.toContain(ACCOUNT);
    expect(JSON.parse(stderr.trim())).toEqual({
      level: 'error',
      event: 'engine_crashed',
      error: { name: 'Error', code: 'ERR_MADE_UP' },
      at: ['reads server.cjs:12:3', 'server.cjs:4:5'],
    });
  });

  it("writes the engine's failure to start without the profile's path, and exits with 1", async () => {
    const taken = join(folder.path, ACCOUNT);
    await writeFile(taken, '');

    const { code, stderr } = await entryRun({
      SCIA_API_TOKEN: 'a-token-made-up-for-this-spec',
      SCIA_PORT: '0',
      SCIA_DATA_DIR: join(taken, 'Scia', 'profile'),
      SCIA_DOWNLOAD_DIR: join(folder.path, 'downloads'),
    });

    expect(code).toBe(1);
    expect(stderr).not.toContain(ACCOUNT);
    expect(JSON.parse(stderr.trim())).toEqual({
      level: 'error',
      event: 'engine_start_failed',
      error: { name: 'Error', code: 'ENOTDIR', syscall: 'mkdir' },
    });
  });

  it('says that its port is taken, and exits with a code of its own (#25)', async () => {
    const other = createServer();
    await new Promise<void>((listening) => {
      other.listen(0, '127.0.0.1', listening);
    });
    const { port } = other.address() as AddressInfo;
    try {
      const { code, stdout } = await entryRun({
        SCIA_API_TOKEN: 'a-token-made-up-for-this-spec',
        SCIA_PORT: String(port),
        SCIA_DATA_DIR: join(folder.path, 'profile'),
        SCIA_DOWNLOAD_DIR: join(folder.path, 'downloads'),
      });

      expect(code).toBe(PORT_TAKEN_EXIT_CODE);
      const last = stdout.trim().split('\n').at(-1) ?? '';
      expect(JSON.parse(last)).toMatchObject({ event: 'listen_failed', port });
    } finally {
      other.close();
    }
  });

  it('says such a failure the same way when it is the cause of another', async () => {
    const missing = join(folder.path, ACCOUNT, 'alldebrid-hosts.json.tmp');
    const cause = await failureOf(() => rename(missing, join(folder.path, 'hosts.json')));

    const described = describeFailure(new Error('The list was not kept.', { cause }));

    expect(JSON.stringify(described)).not.toContain(ACCOUNT);
    expect(described).toEqual({
      name: 'Error',
      message: 'The list was not kept.',
      cause: { name: 'Error', code: 'ENOENT', syscall: 'rename' },
    });
  });

  it('quotes nothing of a text that could not be read as JSON (#361)', async () => {
    const failure = await failureOf(async () => {
      JSON.parse('{"url": hoster.example/f/abc123');
    });

    expect(describeFailure(failure)).toEqual({ name: 'SyntaxError' });
  });

  it('keeps the message of a failure that names no file and runs no program', () => {
    expect(describeFailure(new TypeError('fetch failed'))).toEqual({
      name: 'TypeError',
      message: 'fetch failed',
    });
  });
});
