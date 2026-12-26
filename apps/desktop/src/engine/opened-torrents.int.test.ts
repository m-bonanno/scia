import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readOpened } from './opened-torrents.ts';

describe('the bytes of a .torrent file opened from the system (#598)', () => {
  let folder = '';
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'scia-opened-'));
  });
  afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  it('are the whole file', async () => {
    const path = join(folder, 'a.torrent');
    await writeFile(path, 'd4:infod4:name1:aee');

    expect(Buffer.from(await readOpened(path, 100)).toString()).toBe('d4:infod4:name1:aee');
  });

  it('are one more than the most, of a file larger than that: enough to refuse it', async () => {
    const path = join(folder, 'large.torrent');
    await writeFile(path, Buffer.alloc(5000));

    expect(await readOpened(path, 100)).toHaveLength(101);
  });

  it('are none, of what is no file or is gone', async () => {
    expect(await readOpened(folder, 100)).toHaveLength(0);
    expect(await readOpened(join(folder, 'gone.torrent'), 100)).toHaveLength(0);
  });
});
