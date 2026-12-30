import { LinkPlace, placeOfLink } from '@scia/contracts';
import { Filter, matchesEntry } from './filters.ts';
import type { ListEntry } from './list-entries.ts';

export interface SiteChip {
  readonly place: LinkPlace;
  readonly count: number;
}

// The files of one link share its site: a group is where its first file is.
export function placeOf(entry: ListEntry): LinkPlace {
  const download = entry.kind === 'download' ? entry.download : entry.files[0];
  return download === undefined ? LinkPlace.Other : placeOfLink(download.url);
}

export const entriesOfSite = (
  entries: readonly ListEntry[],
  site: LinkPlace | null,
): readonly ListEntry[] =>
  site === null ? entries : entries.filter((entry) => placeOf(entry) === site);

// Magnets, and links waiting for a choice: the service has them.
export const keepsWaiting = (site: LinkPlace | null): boolean =>
  site === null || site === LinkPlace.AllDebrid;

// The places the list shows rows of, in the order of their chips, with their number (#900). Which
// chip is on is not asked: no number depends on it.
export function placesShown({
  entries,
  waiting,
  filter,
}: {
  // What the search and the kind leave.
  readonly entries: readonly ListEntry[];
  // How many magnets and waiting links they leave.
  readonly waiting: number;
  readonly filter: Filter;
}): readonly SiteChip[] {
  const counts = new Map<LinkPlace, number>();
  const add = (place: LinkPlace, count: number) =>
    counts.set(place, (counts.get(place) ?? 0) + count);
  for (const entry of entries) if (matchesEntry(filter, entry)) add(placeOf(entry), 1);
  if (filter !== Filter.Completed) add(LinkPlace.AllDebrid, waiting);
  // Sorting keeps the order of the sites between two with as many.
  return Object.values(LinkPlace)
    .map((place) => ({ place, count: counts.get(place) ?? 0 }))
    .filter(({ count }) => count > 0)
    .sort(
      (a, b) =>
        Number(a.place === LinkPlace.Other) - Number(b.place === LinkPlace.Other) ||
        b.count - a.count,
    );
}

// One place alone has nothing to be told from.
export const chipsOf = (places: readonly SiteChip[]): readonly SiteChip[] =>
  places.length < 2 ? [] : places;
