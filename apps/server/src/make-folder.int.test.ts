import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFolder } from './make-folder.ts';
import { scratchFolder } from './testing/scratch.ts';

describe('makeFolder', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  beforeEach(async () => {
    folder = await scratchFolder();
  });
  afterEach(() => folder.remove());

  it('takes the root of a drive, which is always there', async () => {
    await expect(makeFolder(parse(folder.path).root)).resolves.toBeUndefined();
  });

  it('makes a folder and those above it, and takes one that is there with what it holds', async () => {
    const films = join(folder.path, 'saved', 'films');
    await makeFolder(films);
    await mkdir(join(films, 'mine'));
    await makeFolder(films);

    expect(await readdir(films)).toEqual(['mine']);
  });

  it('refuses a path where a file stands, or inside one, with the error of the making', async () => {
    const file = join(folder.path, 'a-file');
    await writeFile(file, 'in the way');

    await expect(makeFolder(file)).rejects.toMatchObject({ syscall: 'mkdir' });
    await expect(makeFolder(join(file, 'inside'))).rejects.toMatchObject({ syscall: 'mkdir' });
  });
});
