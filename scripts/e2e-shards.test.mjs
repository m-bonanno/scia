import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { e2eFiles, SECONDS, shardsOf } from './e2e-shards.mjs';

const ROOT = join(import.meta.dirname, '..');
const SCRIPT = join(import.meta.dirname, 'e2e-shards.mjs');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

describe('shardsOf', () => {
  it('gives each file to the part with the least to do, the longest first', () => {
    expect(shardsOf(['a', 'b', 'c', 'd'], 2, { a: 10, b: 60, c: 40, d: 30 })).toEqual([
      ['b', 'a'],
      ['c', 'd'],
    ]);
  });

  it('counts a file never timed as an average one', () => {
    expect(shardsOf(['a', 'b', 'new'], 2, { a: 30, b: 10 })).toEqual([['a'], ['new', 'b']]);
  });
});

describe('the parts of the E2E suite (#749)', () => {
  const files = e2eFiles();

  it('hold every file once, and none is empty', () => {
    const shards = shardsOf(files, 3);

    expect(files.length).toBeGreaterThan(20);
    expect(shards.flat().toSorted()).toEqual(files.toSorted());
    for (const shard of shards) expect(shard).not.toEqual([]);
  });

  it('time no file that is gone', () => {
    expect(files).toEqual(expect.arrayContaining(Object.keys(SECONDS)));
  });

  it('are as many as the jobs of the gates', () => {
    const gates = readFileSync(join(ROOT, '.github', 'workflows', 'gates.yml'), 'utf8');

    expect(gates).toContain('shard: [1, 2, 3]');
    expect(gates).toContain('node scripts/e2e-shards.mjs "$SHARD" 3');
  });

  it('are printed as the paths vitest is given', () => {
    const printed = [1, 2, 3].flatMap((shard) => run(String(shard), '3').stdout.trim().split(' '));

    expect(printed.toSorted()).toEqual(
      files.map((name) => `apps/desktop/e2e/${name}.e2e.test.ts`).toSorted(),
    );
  });

  // Nothing printed would be no filter: the whole suite, in every part.
  it.each([[], ['0', '3'], ['4', '3'], ['99', '99'], ['x', '3']])('refuse %s %s', (...args) => {
    const { status, stdout } = run(...args);

    expect(status).not.toBe(0);
    expect(stdout).toBe('');
  });
});
