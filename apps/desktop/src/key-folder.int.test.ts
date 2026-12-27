import { chmod, open, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scratchFolder } from '@scia/server/testing/scratch.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeyFolder } from './key-folder.ts';

describe('KeyFolder against a real folder', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let directory: string;
  let keys: KeyFolder;
  const read = async (): Promise<string | undefined> => {
    const kept = await keys.read('alldebrid');
    return kept === undefined ? undefined : Buffer.from(kept).toString();
  };

  // Refuses the rename onto the key until it is let go: on Windows a program that reads the key,
  // as an antivirus does. Elsewhere such a rename lands, and a folder that takes no change refuses
  // it: the file beside is there already, and is only written over.
  async function held(): Promise<() => Promise<void>> {
    const file = join(directory, 'alldebrid.key');
    if (process.platform === 'win32') {
      const reader = await open(file, 'r');
      return () => reader.close();
    }
    await writeFile(`${file}.tmp`, '');
    await chmod(directory, 0o555);
    return () => chmod(directory, 0o755);
  }

  beforeEach(async () => {
    folder = await scratchFolder();
    directory = join(folder.path, 'keys');
    keys = new KeyFolder(directory);
  });
  afterEach(async () => {
    await folder.remove();
  });

  it('reads back what it wrote, in a folder it made, with nothing left beside it, until removed', async () => {
    expect(await read()).toBeUndefined();

    await keys.write('alldebrid', Buffer.from('sealed'));

    expect(await read()).toBe('sealed');
    expect(await readdir(directory)).toEqual(['alldebrid.key']);
    await keys.remove('alldebrid');
    expect(await readdir(directory)).toEqual([]);
  });

  it('keeps a key whose rename the system refuses for a moment (#644)', async () => {
    await keys.write('alldebrid', Buffer.from('before'));
    const letGo = await held();
    const startedAt = performance.now();
    setTimeout(() => void letGo(), 300);

    await keys.write('alldebrid', Buffer.from('after')).finally(letGo);
    const tookMs = performance.now() - startedAt;

    expect(await read()).toBe('after');
    expect(await readdir(directory)).toEqual(['alldebrid.key']);
    // The premise: the rename was refused while the file was held.
    expect(tookMs, `the write took ${String(Math.round(tookMs))} ms`).toBeGreaterThanOrEqual(250);
  });

  // Elsewhere what refuses the rename refuses the clearing of the file beside too.
  it.runIf(process.platform === 'win32')(
    'refuses a key whose file stays held, and leaves the one kept before, with nothing beside it',
    async () => {
      await keys.write('alldebrid', Buffer.from('before'));
      const letGo = await held();

      await expect(keys.write('alldebrid', Buffer.from('after')).finally(letGo)).rejects.toThrow(
        /E(PERM|ACCES|BUSY)/,
      );

      expect(await read()).toBe('before');
      expect(await readdir(directory)).toEqual(['alldebrid.key']);
    },
  );
});
