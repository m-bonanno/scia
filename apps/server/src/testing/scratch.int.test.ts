import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { holdingFolder, removeWhole, scratchFolder } from './scratch.ts';

let folder: Awaited<ReturnType<typeof scratchFolder>>;
let held: string;
let letGo: () => Promise<void>;

beforeEach(async () => {
  folder = await scratchFolder();
  held = join(folder.path, 'a', 'folder', 'some', 'levels', 'down');
  await mkdir(join(held, 'in it'), { recursive: true });
  letGo = await holdingFolder(held);
});
afterEach(async () => {
  await letGo();
  await folder.remove();
});

describe('the removal of a folder of a spec (#814)', () => {
  it('waits for one held a moment', async () => {
    const removed = removeWhole(folder.path);
    await expect(Promise.race([removed, Promise.resolve('not yet')])).resolves.toBe('not yet');

    await letGo();
    await removed;

    expect(existsSync(folder.path)).toBe(false);
  });

  it('gives up on one held throughout when its time is over, however deep it is held', async () => {
    const asked = performance.now();

    await expect(removeWhole(folder.path, 300)).rejects.toMatchObject({
      code: expect.stringMatching(/^E(BUSY|PERM|ACCES|NOTEMPTY)$/) as string,
    });

    expect(performance.now() - asked).toBeLessThan(5_000);
  });
});
