import type { Download, LinkPlace } from '@scia/contracts';
import { DownloadStatus, FileKind } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { countByFilter, Filter } from './filters.ts';
import { entriesOf } from './list-entries.ts';
import { narrowEntry, narrowingOf } from './narrowing.ts';
import { chipsOf, entriesOfSite, keepsWaiting, placeOf, placesShown } from './site-chips.ts';

const { Completed, Downloading, Paused, Ready } = DownloadStatus;

let made = 0;
const of = (host: string, overrides: Partial<Download> = {}): Download => {
  made += 1;
  return aDownload({
    id: `d${String(made)}`,
    url: `https://${host}/file-${String(made)}`,
    status: Completed,
    ...overrides,
  });
};
const some = (count: number, host: string, overrides: Partial<Download> = {}): Download[] =>
  Array.from({ length: count }, () => of(host, overrides));

const listed = (downloads: readonly Download[]) =>
  entriesOf(downloads, [{ id: 'album', name: 'Holiday' }]);
const chips = (downloads: readonly Download[], waiting = 0, filter: Filter = Filter.All) =>
  chipsOf(placesShown({ entries: listed(downloads), waiting, filter }));

describe('placeOf (#900)', () => {
  it('reads a group from its first file, whatever of it is shown', () => {
    const [entry] = listed([
      of('cdn.bunkr.cr', { group: 'album', kind: FileKind.Video }),
      of('kebab.scdn.st', { group: 'album', kind: FileKind.Image }),
    ]).flatMap((each) => narrowEntry(each, narrowingOf('', FileKind.Image)) ?? []);

    expect(entry && placeOf(entry)).toBe('bunkr');
  });

  it('reads the link that was added, never the page it was found on nor the service that unlocked it', () => {
    const [entry] = listed([of('mega.nz', { via: 'alldebrid' })]);

    expect(entry && placeOf(entry)).toBe('mega');
  });
});

describe('chipsOf (#900)', () => {
  const mixed = [
    ...some(2, 'www.reddit.com'),
    of('i.redd.it', { status: Downloading }),
    of('vimeo.com', { status: Paused }),
    of('github.com', { status: Ready }),
    of('example.com', { status: Downloading }),
    ...some(3, 'cdn.bunkr.cr', { group: 'album' }),
  ];

  it.each(Object.values(Filter))('counts every row "%s" shows, once', (filter) => {
    const total = chips(mixed, 2, filter).reduce((sum, { count }) => sum + count, 0);

    expect(total).toBe(countByFilter(listed(mixed), 2)[filter]);
  });

  it('puts the most numerous first, by the number on the chip: an album is one', () => {
    expect(
      chips([...some(200, 'cdn.bunkr.cr', { group: 'album' }), ...some(2, 'vimeo.com')]),
    ).toEqual([
      { place: 'vimeo', count: 2 },
      { place: 'bunkr', count: 1 },
    ]);
  });

  it('keeps those with as many in the order of the sites, and "Other" last whatever its number', () => {
    expect(
      chips([
        ...some(9, 'example.com'),
        of('mega.nz'),
        of('vimeo.com'),
        of('alldebrid.com'),
        of('www.reddit.com'),
      ]).map(({ place }) => place),
    ).toEqual(['reddit', 'vimeo', 'mega', 'alldebrid', 'other']);
  });

  it('gives none for one place alone, nor for an empty list', () => {
    expect(chips(some(3, 'www.reddit.com'))).toEqual([]);
    expect(chips([])).toEqual([]);
  });

  it('leaves out a place the tab shows nothing of', () => {
    expect(chips(mixed, 0, Filter.Completed).map(({ place }) => place)).toEqual([
      'reddit',
      'bunkr',
    ]);
  });

  it('counts magnets and waiting links under AllDebrid, but under "Completed"', () => {
    const list = [of('mega.nz', { status: Ready }), of('mega.nz'), of('alldebrid.com')];

    expect(chips(list, 3)).toEqual([
      { place: 'alldebrid', count: 4 },
      { place: 'mega', count: 2 },
    ]);
    expect(chips(list, 3, Filter.Completed)).toEqual([
      { place: 'mega', count: 1 },
      { place: 'alldebrid', count: 1 },
    ]);
  });
});

describe('what a site keeps (#900)', () => {
  it('is the entries of its place, and with no site on every one', () => {
    const entries = listed([of('www.reddit.com'), of('vimeo.com'), of('v.redd.it')]);

    expect(entriesOfSite(entries, 'reddit')).toEqual([entries[0], entries[2]]);
    expect(entriesOfSite(entries, null)).toBe(entries);
  });

  it('is what waits on the service under AllDebrid alone, or with no site on', () => {
    const sites: readonly (LinkPlace | null)[] = [null, 'alldebrid', 'mega', 'other'];

    expect(sites.filter(keepsWaiting)).toEqual([null, 'alldebrid']);
  });
});
