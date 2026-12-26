import { afterEach, describe, expect, it, vi } from 'vitest';
import { namespacesRefused } from './user-namespaces.ts';

// Node itself stands for a probe that answers: it is on every system the specs run on.
const NODE = process.execPath;

// A variable of main's that no probe needs.
const SECRET = 'SCIA_SECRET_OF_MAIN';

// A probe that answers "allowed" only when main's variable did not reach it and its PATH is the one
// given. Not its whole environment: on Windows libuv adds what the system needs (SYSTEMROOT) to any.
const PROBE_OF = (path: string | undefined) =>
  `process.exit(process.env.${SECRET} === undefined && process.env.PATH === ${path === undefined ? 'undefined' : JSON.stringify(path)} ? 0 : 1)`;

describe('namespacesRefused', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('gives the probe PATH alone of the environment main has', async () => {
    vi.stubEnv(SECRET, 'not for the probe');

    expect(
      await namespacesRefused({ command: NODE, args: ['-e', PROBE_OF(process.env.PATH)] }),
    ).toBe(false);
  });

  it('gives the probe no PATH where main has none', async () => {
    vi.stubEnv(SECRET, 'not for the probe');
    vi.stubEnv('PATH', undefined);

    expect(await namespacesRefused({ command: NODE, args: ['-e', PROBE_OF(undefined)] })).toBe(
      false,
    );
  });

  it('says allowed when the probe succeeds', async () => {
    expect(await namespacesRefused({ command: NODE, args: ['-e', ''] })).toBe(false);
  });

  it('says refused when the probe fails, as AppRun reads it', async () => {
    expect(await namespacesRefused({ command: NODE, args: ['-e', 'process.exit(1)'] })).toBe(true);
  });

  // AppRun adds --no-sandbox when unshare is missing too.
  it('says refused when the probe does not exist', async () => {
    expect(await namespacesRefused({ command: 'scia-no-such-probe', args: [] })).toBe(true);
  });

  it('says refused when the probe does not answer within its limit', async () => {
    const started = performance.now();
    const refused = await namespacesRefused({
      command: NODE,
      args: ['-e', 'setTimeout(() => {}, 10_000)'],
      limitMs: 200,
    });

    expect(refused).toBe(true);
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
