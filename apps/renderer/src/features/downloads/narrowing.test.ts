import type { Bundle, Download, Magnet } from '@scia/contracts';
import { BundleStatus, DownloadStatus, FileKind, MagnetStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import type { ListEntry } from './list-entries.ts';
import {
  bundleShown,
  isNarrowed,
  KIND_LABELS,
  KIND_ORDER,
  magnetShown,
  narrowEntry,
  narrowingOf,
} from './narrowing.ts';
import { aDownload } from '@/test/a-download.ts';

const plain = (overrides: Partial<Download>): ListEntry => ({
  kind: 'download',
  download: aDownload({ status: DownloadStatus.Completed, ...overrides }),
});
const finds = (text: string, entry: ListEntry, kind: FileKind | null = null): boolean =>
  narrowEntry(entry, narrowingOf(text, kind)) !== null;

const groupOf = (name: string, files: readonly Download[]): ListEntry => ({
  kind: 'group',
  group: { id: 'g', name },
  files,
  shown: files,
});
const shownOf = (entry: ListEntry | null): string[] => {
  if (entry?.kind !== 'group') throw new Error('no group');
  return entry.shown.map((file) => file.fileName);
};

const aMagnet = (name: string): Magnet => ({
  id: 'm',
  name,
  status: MagnetStatus.Fetching,
  totalBytes: null,
  downloadedBytes: 0,
  bytesPerSecond: 0,
  failure: null,
  accountMagnet: null,
  createdAt: '2026-12-08T10:00:00.000Z',
});
const aBundle = (name: string, ...files: string[]): Bundle => ({
  id: 'b',
  name,
  status: BundleStatus.Choosing,
  failure: null,
  files: files.map((file) => ({ name: file, size: 1 })),
  unavailable: 0,
  leftOut: 0,
  createdAt: '2026-12-08T10:00:00.000Z',
});

describe('a search of the list (#489)', () => {
  it('ignores case', () => {
    expect(finds('HOLIDAY', plain({ fileName: 'holiday.mp4' }))).toBe(true);
  });

  it('ignores accents, either way', () => {
    expect(finds('cafe', plain({ fileName: 'Café.pdf' }))).toBe(true);
    expect(finds('café', plain({ fileName: 'Cafe.pdf' }))).toBe(true);
  });

  it('finds a part of a word', () => {
    expect(finds('olida', plain({ fileName: 'holiday.mp4' }))).toBe(true);
  });

  it('needs every word, each in any of the row’s texts', () => {
    const cat = plain({
      title: 'Cat',
      fileName: 'cat.mp4',
      url: 'https://www.youtube.com/watch?v=1',
    });
    expect(finds('youtube cat', cat)).toBe(true);
    expect(finds('youtube dog', cat)).toBe(false);
  });

  it('finds the link’s host', () => {
    expect(finds('mega.nz', plain({ url: 'https://mega.nz/file/abc', fileName: 'x.zip' }))).toBe(
      true,
    );
  });

  it('never finds the path or the query of a row that shows a name', () => {
    const video = plain({ url: 'https://example.com/watch?v=abc', fileName: 'video.mp4' });
    expect(finds('watch', video)).toBe(false);
    expect(finds('v=abc', video)).toBe(false);
  });

  it('finds a ready row by the address it shows as its name', () => {
    const ready = plain({
      status: DownloadStatus.Ready,
      kind: FileKind.Other,
      url: 'https://www.example.com/files/page.html?id=7',
      fileName: 'page.html',
    });
    expect(finds('files/page', ready)).toBe(true);
  });

  it('never finds the folder', () => {
    expect(finds('downloads', plain({ directory: '/home/me/Downloads' }))).toBe(false);
  });

  it('gives a link it cannot read no host, and does not throw', () => {
    expect(finds('film', plain({ url: 'not a link', fileName: 'film.mkv' }))).toBe(true);
    expect(finds('not', plain({ url: 'not a link', fileName: 'film.mkv' }))).toBe(false);
  });

  it('finds a video’s title', () => {
    expect(finds('sunset', plain({ title: 'Sunset at sea', fileName: 'watch' }))).toBe(true);
  });

  it('is no narrowing when empty or only white space', () => {
    expect(isNarrowed(narrowingOf('  \t ', null))).toBe(false);
    expect(isNarrowed(narrowingOf('', FileKind.Video))).toBe(true);
    expect(isNarrowed(narrowingOf(' a ', null))).toBe(true);
  });

  it('gives the very entry back when nothing narrows', () => {
    const entry = plain({});
    expect(narrowEntry(entry, narrowingOf('', null))).toBe(entry);
  });

  describe('of a group', () => {
    const files = [
      aDownload({ id: 'f1', fileName: 'day-001.jpg', kind: FileKind.Image, group: 'g' }),
      aDownload({ id: 'f2', fileName: 'day-002.mp4', kind: FileKind.Video, group: 'g' }),
      aDownload({ id: 'f3', fileName: 'day-003.jpg', kind: FileKind.Image, group: 'g' }),
    ];
    const holiday = groupOf('Holiday', files);

    it('keeps every file when its folder’s name matches', () => {
      expect(shownOf(narrowEntry(holiday, narrowingOf('holi', null)))).toEqual([
        'day-001.jpg',
        'day-002.mp4',
        'day-003.jpg',
      ]);
    });

    it('keeps only the files that match by their own name', () => {
      expect(shownOf(narrowEntry(holiday, narrowingOf('003', null)))).toEqual(['day-003.jpg']);
    });

    it('matches a file by its folder’s words and its own together', () => {
      expect(shownOf(narrowEntry(holiday, narrowingOf('holiday 002', null)))).toEqual([
        'day-002.mp4',
      ]);
    });

    it('keeps the group whole in its files and line', () => {
      const narrowed = narrowEntry(holiday, narrowingOf('003', null));
      expect(narrowed?.kind === 'group' && narrowed.files).toBe(files);
    });

    it('keeps only the files of the kind, and leaves when none is', () => {
      expect(shownOf(narrowEntry(holiday, narrowingOf('', FileKind.Image)))).toEqual([
        'day-001.jpg',
        'day-003.jpg',
      ]);
      expect(narrowEntry(holiday, narrowingOf('', FileKind.Audio))).toBeNull();
      expect(narrowEntry(holiday, narrowingOf('002', FileKind.Image))).toBeNull();
    });

    it('leaves when nothing matches', () => {
      expect(narrowEntry(holiday, narrowingOf('zzz', null))).toBeNull();
    });
  });

  describe('of what waits on a service or a choice', () => {
    it('finds a magnet by its name, never under a kind', () => {
      expect(magnetShown(aMagnet('Ubuntu ISO'), narrowingOf('ubuntu', null))).toBe(true);
      expect(magnetShown(aMagnet('Ubuntu ISO'), narrowingOf('debian', null))).toBe(false);
      expect(magnetShown(aMagnet('Ubuntu ISO'), narrowingOf('', FileKind.Archive))).toBe(false);
      expect(magnetShown(aMagnet('Ubuntu ISO'), narrowingOf('', null))).toBe(true);
    });

    it('finds a link waiting for a choice by its name or a listed file’s, never under a kind', () => {
      const folder = aBundle('Photos', 'beach.jpg', 'tree.jpg');
      expect(bundleShown(folder, narrowingOf('photos', null))).toBe(true);
      expect(bundleShown(folder, narrowingOf('beach', null))).toBe(true);
      expect(bundleShown(folder, narrowingOf('car', null))).toBe(false);
      expect(bundleShown(folder, narrowingOf('', FileKind.Image))).toBe(false);
    });
  });
});

describe('the kinds of the menu (#489)', () => {
  it('come in the issue’s order, every kind once', () => {
    expect(KIND_ORDER).toEqual([
      FileKind.Video,
      FileKind.Audio,
      FileKind.Archive,
      FileKind.Program,
      FileKind.Document,
      FileKind.Image,
      FileKind.Other,
    ]);
    expect(new Set(KIND_ORDER)).toEqual(new Set(Object.values(FileKind)));
    expect(KIND_ORDER.map((kind) => KIND_LABELS[kind])).toEqual([
      'Video',
      'Audio',
      'Archive',
      'Program',
      'Document',
      'Image',
      'Other',
    ]);
  });
});
