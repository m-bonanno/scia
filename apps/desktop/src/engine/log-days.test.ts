import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropOldDays, lastDays } from './log-days.ts';

const now = new Date(2026, 11, 28, 12, 0, 0);
const OLD = '[2026-12-20 09:00:00.000] [info]  boot {\n  version: "1.0.0"\n}\n';
const NEW = '[2026-12-22 09:00:00.000] [warn]  engine_exited {\n  code: 1\n}\n';

describe('lastDays', () => {
  it('keeps the last seven days, a line of several with the day it began', () => {
    expect(lastDays(OLD + NEW, now)).toBe(NEW);
  });

  it('keeps the whole of a log that is all recent, and nothing of an old one', () => {
    expect(lastDays(NEW + NEW, now)).toBe(NEW + NEW);
    expect(lastDays(OLD, now)).toBe('');
    expect(lastDays('', now)).toBe('');
  });
});

describe('dropOldDays', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'scia-log-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the recent lines alone, and removes a file with none', async () => {
    const [log, older] = [join(dir, 'main.log'), join(dir, 'main.old.log')];
    await writeFile(log, OLD + NEW);
    await writeFile(older, OLD);

    dropOldDays([older, log], now);

    expect(await readFile(log, 'utf8')).toBe(NEW);
    await expect(readFile(older)).rejects.toThrow('ENOENT');
  });

  it('does nothing without a log, and never keeps Scia from starting', () => {
    expect(() => {
      dropOldDays([join(dir, 'main.log'), dir], now);
    }).not.toThrow();
  });
});
