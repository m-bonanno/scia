import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isFolder } from './download-location.ts';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scia-folder-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('isFolder', () => {
  it('says a folder on the disk is one, and a file or nothing is not', async () => {
    const folder = join(root, 'Python course');
    await mkdir(folder);
    const file = join(root, 'Holiday 2026');
    await writeFile(file, 'not a folder');

    expect(await isFolder(folder)).toBe(true);
    expect(await isFolder(file)).toBe(false);
    expect(await isFolder(join(root, 'gone'))).toBe(false);
  });
});
