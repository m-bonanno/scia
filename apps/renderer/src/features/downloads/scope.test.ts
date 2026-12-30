import type { Download } from '@scia/contracts';
import { AllCommand, DownloadStatus, FileKind } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { entriesOf, type ListEntry } from './list-entries.ts';
import { narrowEntry, narrowingOf } from './narrowing.ts';
import { ALL_WORDS, MATCHING_WORDS, scopeActions, scopedCommand, wordsOf } from './scope.ts';

const { Completed, Downloading, Failed, Paused, Queued, Ready } = DownloadStatus;

const rowOf = (id: string, status: DownloadStatus): ListEntry => ({
  kind: 'download',
  download: aDownload({ id, status }),
});

const files = (kind: FileKind, prefix: string, count: number, status: DownloadStatus): Download[] =>
  Array.from({ length: count }, (_, index) => {
    const id = `${prefix}${String(index + 1)}`;
    return aDownload({ id, kind, status, group: 'album', fileName: `${id}.bin` });
  });

const kept = (downloads: readonly Download[], text: string, kind: FileKind | null) =>
  entriesOf(downloads, [{ id: 'album', name: 'Holiday' }]).flatMap(
    (entry) => narrowEntry(entry, narrowingOf(text, kind)) ?? [],
  );

describe('scopeActions (#924)', () => {
  it('gives each button the downloads of its own state', () => {
    const actions = scopeActions([
      rowOf('ready', Ready),
      rowOf('queued', Queued),
      rowOf('running', Downloading),
      rowOf('paused', Paused),
      rowOf('failed', Failed),
      rowOf('done', Completed),
    ]);

    expect(actions).toEqual({
      start: ['ready'],
      pause: ['queued', 'running'],
      resume: ['paused'],
      clear: { ids: ['done'], count: 1 },
    });
  });

  it('takes a group shown whole only once all of it is completed, and counts it once', () => {
    const done = files(FileKind.Video, 'v', 2, Completed);
    const under = files(FileKind.Video, 'w', 2, Downloading);

    expect(scopeActions(kept([...done, ...under], '', FileKind.Video)).clear).toEqual({
      ids: [],
      count: 0,
    });
    expect(scopeActions(kept(done, '', FileKind.Video)).clear).toEqual({
      ids: ['v1', 'v2'],
      count: 1,
    });
  });

  it.each([Completed, Downloading])(
    'takes the completed files shown of a group shown in part, the others being %s',
    (others) => {
      const videos = files(FileKind.Video, 'v', 5, Completed);
      const images = files(FileKind.Image, 'i', 3, others);

      expect(scopeActions(kept([...videos, ...images], '', FileKind.Video)).clear).toEqual({
        ids: ['v1', 'v2', 'v3', 'v4', 'v5'],
        count: 5,
      });
    },
  );

  it('leaves a file still under way among those shown of a group shown in part', () => {
    const downloads = [
      ...files(FileKind.Video, 'v', 1, Completed),
      ...files(FileKind.Video, 'w', 1, Downloading),
      ...files(FileKind.Image, 'i', 1, Completed),
    ];

    expect(scopeActions(kept(downloads, '', FileKind.Video))).toMatchObject({
      pause: ['w1'],
      clear: { ids: ['v1'], count: 1 },
    });
  });

  it('counts as whole a group found by the name of its folder', () => {
    const downloads = [
      ...files(FileKind.Video, 'v', 1, Completed),
      ...files(FileKind.Image, 'i', 1, Paused),
    ];

    expect(scopeActions(kept(downloads, 'holiday', null))).toMatchObject({
      resume: ['i1'],
      clear: { ids: [], count: 0 },
    });
  });

  it('acts on the files shown of a group alone', () => {
    const downloads = [
      ...files(FileKind.Video, 'v', 2, Downloading),
      ...files(FileKind.Image, 'i', 2, Downloading),
    ];

    expect(scopeActions(kept(downloads, '', FileKind.Video)).pause).toEqual(['v1', 'v2']);
  });
});

describe('scopedCommand (#924)', () => {
  const actionsOf = (...statuses: readonly DownloadStatus[]) =>
    scopeActions(statuses.map((status, index) => rowOf(String(index), status)));

  it('pauses while there is something to pause, then resumes, whether Scia is paused or not', () => {
    for (const paused of [false, true]) {
      expect(scopedCommand(actionsOf(Paused, Queued), paused)).toEqual({
        command: AllCommand.Pause,
        whole: false,
      });
      expect(scopedCommand(actionsOf(Paused, Completed), paused)).toEqual({
        command: AllCommand.Resume,
        whole: false,
      });
    }
  });

  it('is the way out of a pause of Scia with nothing in the scope to pause or resume, and nothing otherwise', () => {
    expect(scopedCommand(actionsOf(Completed), true)).toEqual({
      command: AllCommand.Resume,
      whole: true,
    });
    expect(scopedCommand(actionsOf(Completed), false)).toBeUndefined();
  });
});

describe('the words of the buttons (#924)', () => {
  it.each([
    [null, false, 'all', 'completed', 'Clear 3 completed'],
    ['reddit', false, 'Reddit', 'Reddit', 'Clear 3 completed from Reddit'],
    ['alldebrid', false, 'AllDebrid', 'AllDebrid', 'Clear 3 completed from AllDebrid'],
    ['other', false, 'matching', 'matching', 'Clear 3 completed'],
    ['reddit', true, 'matching', 'matching', 'Clear 3 completed'],
    [null, true, 'matching', 'matching', 'Clear 3 completed'],
  ] as const)(
    'with the site %s, a kind or a search on %s, say "%s"',
    (site, narrowed, what, cleared, asked) => {
      const words = wordsOf({ site, narrowed });

      expect(words.start).toBe(`Start ${what}`);
      expect(words.commands).toEqual({ pause: `Pause ${what}`, resume: `Resume ${what}` });
      expect(words.clear).toBe(`Clear ${cleared}`);
      expect(words.question(3)).toBe(asked);
    },
  );

  it('say the whole list, or what matches', () => {
    expect(ALL_WORDS).toMatchObject({
      start: 'Start all',
      commands: { pause: 'Pause all', resume: 'Resume all' },
      clear: 'Clear completed',
    });
    expect(MATCHING_WORDS).toMatchObject({
      start: 'Start matching',
      commands: { pause: 'Pause matching', resume: 'Resume matching' },
      clear: 'Clear matching',
    });
    expect(ALL_WORDS.question(1200)).toBe('Clear 1,200 completed');
    expect(MATCHING_WORDS.question(3)).toBe('Clear 3 completed');
  });
});
