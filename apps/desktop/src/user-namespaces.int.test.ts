import { afterEach, describe, expect, it, vi } from 'vitest';
import { namespacesRefused } from './user-namespaces.ts';

// Node itself stands for a probe that answers: it is on every system the specs run on.
const NODE = process.execPath;

// A probe that answers "allowed" only when its environment is exactly what it is given.
const ONLY = (names: string) =>
  `process.exit(Object.keys(process.env).sort().join(',') === '${names}' ? 0 : 1)`;

describe('namespacesRefused', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // main's environment holds what no probe needs: nothing of it but PATH reaches the probe.
  it('gives the probe PATH alone of the environment main has', async () => {
    vi.stubEnv('SCIA_SECRET_OF_MAIN', 'not for the probe');

    expect(await namespacesRefused({ command: NODE, args: ['-e', ONLY('PATH')] })).toBe(false);
  });

  it('gives the probe nothing where main has no PATH', async () => {
    vi.stubEnv('PATH', undefined);

    expect(await namespacesRefused({ command: NODE, args: ['-e', ONLY('')] })).toBe(false);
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
