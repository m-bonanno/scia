import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RunProgram, SPARSE_LIMIT_MS, sparseMarkerFor } from './sparse-file.ts';
import { neverAnswers } from './testing/never-answers.ts';

const never = new AbortController().signal;

describe('sparseMarkerFor (#182)', () => {
  // As Windows says it, for a spec that runs elsewhere too.
  beforeEach(() => {
    vi.stubEnv('SystemRoot', process.env.SystemRoot ?? 'C:\\Windows');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("on Windows, runs the system's own fsutil by its full path, hidden, bounded, and with nothing of the engine's environment", async () => {
    vi.stubEnv('SystemRoot', 'C:\\Windows');
    vi.stubEnv('SCIA_API_TOKEN', 'the-engine-token');
    vi.stubEnv('PATH', 'C:\\somewhere');
    const asked: Parameters<RunProgram>[] = [];
    const mark = sparseMarkerFor('win32', {
      run: async (...given) => {
        asked.push(given);
      },
    });

    await mark('sample.bin.scia', never);

    expect(asked).toEqual([
      [
        join('C:\\Windows', 'System32', 'fsutil.exe'),
        ['sparse', 'setflag', 'sample.bin.scia'],
        {
          timeout: SPARSE_LIMIT_MS,
          windowsHide: true,
          env: { SystemRoot: 'C:\\Windows' },
          signal: never,
        },
      ],
    ]);
  });

  // A bare name with no PATH is looked for in the engine's own folder first.
  it.each([
    ['nothing', undefined],
    ['an empty name', ''],
    ['a folder inside another', 'Windows'],
  ])(
    'refuses, and runs nothing, where Windows says %s of its own folder (#267)',
    async (_what, root) => {
      vi.stubEnv('SystemRoot', root);
      const run = vi.fn<RunProgram>(() => Promise.resolve());

      await expect(sparseMarkerFor('win32', { run })('sample.bin.scia', never)).rejects.toThrow(
        'SystemRoot',
      );

      expect(run).not.toHaveBeenCalled();
    },
  );

  it('asks nothing of a system whose `truncate` leaves a hole already', async () => {
    const run = vi.fn<RunProgram>(() => Promise.resolve());

    await sparseMarkerFor('linux', { run })('sample.bin.scia', never);

    expect(run).not.toHaveBeenCalled();
  });

  it('ends a program that never answers at its limit, and says so', async () => {
    const mark = sparseMarkerFor('win32', { run: neverAnswers, limitMs: 300 });
    const began = performance.now();

    await expect(mark('sample.bin.scia', never)).rejects.toMatchObject({ killed: true });

    expect(performance.now() - began).toBeLessThan(10_000);
  });

  it('ends a program that never answers as soon as it is told to stop (#267)', async () => {
    const mark = sparseMarkerFor('win32', { run: neverAnswers, limitMs: 20_000 });
    const stop = new AbortController();
    const began = performance.now();

    const marked = mark('sample.bin.scia', stop.signal);
    stop.abort();

    await expect(marked).rejects.toMatchObject({ code: 'ABORT_ERR' });
    expect(performance.now() - began).toBeLessThan(10_000);
  });
});
