import { describe, expect, it } from 'vitest';
import { namespacesRefused } from './user-namespaces.ts';

// Node itself stands for a probe that answers: it is on every system the specs run on.
const NODE = process.execPath;

describe('namespacesRefused', () => {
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
