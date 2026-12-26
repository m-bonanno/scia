import { chmod, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineAccess } from './engine-access.ts';
import { trashDownloads } from './trash.ts';

// The system's trash is a folder of this spec's: a file sent to it is moved there, which is what
// the real trash does on this disk. Where it is the system's, the spec says so by its name.
let root: string;
let trashFolder: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'scia-trash-'));
  trashFolder = join(root, 'fake-system-trash');
  await mkdir(trashFolder);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const sendToTrash = (path: string) =>
  rename(path, join(trashFolder, `${String(Date.now())}-${basename(path)}`));

// An engine that answers the trash plan given and counts the removals it is asked for.
function engineWith(plan: unknown, removed = { count: 0, unfinished: 0 }) {
  const fetch = vi.fn<EngineAccess['fetch']>(async (url) =>
    Response.json(url.endsWith('/downloads/trash') ? { data: plan } : { data: removed }, {
      status: 200,
    }),
  );
  return { engine: { origin: 'http://127.0.0.1:47821', apiToken: 'token', fetch }, fetch };
}

const removalsOf = (fetch: ReturnType<typeof engineWith>['fetch']) =>
  fetch.mock.calls
    .filter(([url]) => url.endsWith('/downloads/remove'))
    .map(([, init]) => JSON.parse(init.body ?? '{}') as { ids: string[] });

describe('trashDownloads', () => {
  it('sends each finished file to the trash and takes its row off the list', async () => {
    const path = join(root, 'film.mkv');
    await writeFile(path, 'film');
    const { engine, fetch } = engineWith(
      { files: [{ id: 'a', path }], folders: [] },
      { count: 1, unfinished: 0 },
    );

    expect(await trashDownloads(['a'], engine, 1000, sendToTrash)).toEqual({
      removed: 1,
      refused: 0,
    });
    expect(await readdir(root)).toEqual(['fake-system-trash']);
    expect(removalsOf(fetch)).toEqual([{ ids: ['a'] }]);
  });

  it('takes the row off the list when its file is already gone, with no notice to give', async () => {
    const trash = vi.fn(sendToTrash);
    const { engine, fetch } = engineWith(
      { files: [{ id: 'a', path: join(root, 'gone.mkv') }], folders: [] },
      { count: 1, unfinished: 0 },
    );

    expect(await trashDownloads(['a'], engine, 1000, trash)).toEqual({ removed: 1, refused: 0 });
    expect(trash).not.toHaveBeenCalled();
    expect(removalsOf(fetch)).toEqual([{ ids: ['a'] }]);
  });

  it('keeps the row of a file the trash refuses, and says how many it refused', async () => {
    const path = join(root, 'held.mkv');
    await writeFile(path, 'held');
    const refusing = async () => {
      throw new Error('The file is in use.');
    };
    const { engine, fetch } = engineWith(
      { files: [{ id: 'held', path }], folders: [] },
      { count: 1, unfinished: 0 },
    );

    expect(await trashDownloads(['held'], engine, 1000, refusing)).toEqual({
      removed: 0,
      refused: 1,
    });
    expect(removalsOf(fetch)).toEqual([]);
    expect(await readdir(root)).toEqual(['fake-system-trash', 'held.mkv']);
  });

  it('sends a group folder that holds only the empty subfolders Scia made for its downloads', async () => {
    const folder = join(root, 'Course');
    const made = join(folder, 'part');
    await mkdir(join(made, 'empty'), { recursive: true });
    const { engine } = engineWith({
      files: [],
      folders: [{ path: folder, subfolders: [made, join(made, 'empty')] }],
    });
    await trashDownloads(['g'], engine, 1000, sendToTrash);
    expect(await readdir(trashFolder)).toEqual([expect.stringContaining('Course')]);
  });

  it('keeps a group folder that holds an empty subfolder a person made', async () => {
    const folder = join(root, 'Course');
    await mkdir(join(folder, 'mine'), { recursive: true });
    const made = join(folder, 'part');
    await mkdir(made);
    const { engine } = engineWith({ files: [], folders: [{ path: folder, subfolders: [made] }] });
    await trashDownloads(['g'], engine, 1000, sendToTrash);
    expect(await readdir(folder)).toEqual(['mine', 'part']);
    expect(await readdir(trashFolder)).toEqual([]);
  });

  it('keeps a group folder that holds a file, Scia subfolder or not', async () => {
    const folder = join(root, 'Other');
    const made = join(folder, 'part');
    await mkdir(made, { recursive: true });
    await writeFile(join(made, 'someone-elses.bin'), 'mine');
    const { engine } = engineWith({ files: [], folders: [{ path: folder, subfolders: [made] }] });
    await trashDownloads(['g'], engine, 1000, sendToTrash);
    expect(await readdir(made)).toEqual(['someone-elses.bin']);
  });

  // Windows does not deny a read by mode, so the folder would be sent away there: Linux proves it.
  it.skipIf(process.platform === 'win32')(
    'answers the rows it can when a folder cannot be read after a file left',
    async () => {
      const path = join(root, 'film.mkv');
      await writeFile(path, 'film');
      const folder = join(root, 'Locked');
      await mkdir(folder);
      await chmod(folder, 0o000);
      try {
        const { engine, fetch } = engineWith(
          { files: [{ id: 'a', path }], folders: [{ path: folder, subfolders: [] }] },
          { count: 1, unfinished: 0 },
        );
        expect(await trashDownloads(['a'], engine, 1000, sendToTrash)).toEqual({
          removed: 1,
          refused: 0,
        });
        expect(removalsOf(fetch)).toEqual([{ ids: ['a'] }]);
      } finally {
        await chmod(folder, 0o755);
      }
    },
  );

  it('never sends what is not an id, nor asks the engine', async () => {
    const { engine, fetch } = engineWith({ files: [], folders: [] });

    for (const ids of [[], ['../settings'], [''], 'a', { ids: ['a'] }, [42], ['x'.repeat(65)]]) {
      await expect(trashDownloads(ids, engine, 1000, sendToTrash)).rejects.toThrow(
        'Not a download id.',
      );
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses an engine that does not answer the plan', async () => {
    const fetch = vi.fn<EngineAccess['fetch']>(async () => new Response('', { status: 500 }));
    const engine = { origin: 'http://127.0.0.1:47821', apiToken: 'token', fetch };

    await expect(trashDownloads(['a'], engine, 1000, sendToTrash)).rejects.toThrow(
      'The engine does not answer the trash request.',
    );
  });
});
