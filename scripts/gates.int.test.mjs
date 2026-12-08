import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TEST_REPORT, main } from './gates.mjs';

let root;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'scia-gates-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// A run of the gates that starts none, on a real disk: what main takes away before the gates is
// what it reads after them.
async function runIn(report) {
  const seen = [];
  await main({
    root,
    env: {},
    git: () => 'abc1234',
    run: () => {
      seen.push(existsSync(report));
      return Promise.resolve({ ok: true });
    },
    now: () => 0,
    publishLine: () => undefined,
  });
  return seen;
}

describe('main, on a real disk', () => {
  it('takes away the report an earlier run left, before the gates run', async () => {
    const report = path.join(root, TEST_REPORT);
    mkdirSync(path.dirname(report), { recursive: true });
    writeFileSync(report, '{"testResults":[]}');

    expect(await runIn(report)).toEqual([false]);
  });

  it('runs the gates when no earlier report is there to take away', async () => {
    expect(await runIn(path.join(root, TEST_REPORT))).toEqual([false]);
  });
});
