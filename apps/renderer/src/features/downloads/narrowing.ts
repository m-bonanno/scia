import type { Bundle, Download, Magnet } from '@scia/contracts';
import { FileKind } from '@scia/core';
import type { ListEntry } from './list-entries.ts';
import { shownName } from './shown-name.ts';

// The order the menu offers them in (#489), not the order the kinds are declared in.
export const KIND_ORDER: readonly FileKind[] = [
  FileKind.Video,
  FileKind.Audio,
  FileKind.Archive,
  FileKind.Program,
  FileKind.Document,
  FileKind.Image,
  FileKind.Other,
];

export const KIND_LABELS: Readonly<Record<FileKind, string>> = {
  video: 'Video',
  audio: 'Audio',
  archive: 'Archive',
  program: 'Program',
  document: 'Document',
  image: 'Image',
  other: 'Other',
};

// One download of a kind, in a sentence; more of them take an "s".
export const KIND_NOUNS: Readonly<Record<FileKind, string>> = {
  video: 'video',
  audio: 'audio file',
  archive: 'archive',
  program: 'program',
  document: 'document',
  image: 'image',
  other: 'other file',
};

// What a search and the kind menu keep of the list (#489): in memory only, never sent anywhere.
export interface Narrowing {
  readonly words: readonly string[];
  readonly kind: FileKind | null;
}

// Case and accents ignored: "cafe" finds "Café", and "café" finds "Cafe".
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function narrowingOf(text: string, kind: FileKind | null): Narrowing {
  return {
    words: fold(text)
      .split(/\s+/)
      .filter((word) => word !== ''),
    kind,
  };
}

export const isNarrowed = ({ words, kind }: Narrowing): boolean =>
  words.length > 0 || kind !== null;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

// The name the row shows, its file's name and its link's host: never the rest of the link, whose
// paths and queries give false matches, nor the folder, which almost every row shares. A ready row
// that shows its address shows its path too, and is found by what it shows.
const textsOf = (download: Download): string[] => [
  shownName(download),
  download.fileName,
  hostOf(download.url),
];

function matches(texts: readonly string[], words: readonly string[]): boolean {
  const folded = texts.map(fold);
  return words.every((word) => folded.some((text) => text.includes(word)));
}

const ofKind = (download: Download, kind: FileKind | null): boolean =>
  kind === null || download.kind === kind;

// A group is found by its folder's name or by its files', and shows the files found: all of them
// (of the kind) when its folder's name is what matched.
export function narrowEntry(entry: ListEntry, narrowing: Narrowing): ListEntry | null {
  if (!isNarrowed(narrowing)) return entry;
  const { words, kind } = narrowing;
  if (entry.kind === 'download') {
    const { download } = entry;
    return ofKind(download, kind) && matches(textsOf(download), words) ? entry : null;
  }
  const byKind = entry.files.filter((file) => ofKind(file, kind));
  const shown = matches([entry.group.name], words)
    ? byKind
    : byKind.filter((file) => matches([entry.group.name, ...textsOf(file)], words));
  return shown.length === 0 ? null : { ...entry, shown };
}

// What waits on the service or on a choice has no kind yet: shown under "All kinds" only.
export const magnetShown = (magnet: Magnet, { words, kind }: Narrowing): boolean =>
  kind === null && matches([magnet.name], words);

export const bundleShown = (bundle: Bundle, { words, kind }: Narrowing): boolean =>
  kind === null && matches([bundle.name, ...bundle.files.map((file) => file.name)], words);
