import { type Download, LINK_PLACE_NAME, LinkPlace } from '@scia/contracts';
import { AllCommand, canPause, DownloadStatus } from '@scia/core';
import { formatCount } from '@/lib/format.ts';
import { entryCompleted, type ListEntry } from './list-entries.ts';

// What "Start", "Pause", "Resume" and "Clear" act on while a search, a kind or a site narrows the list
// (#924): what it keeps, whatever the tab shows of it.
export interface ScopeActions {
  readonly start: readonly string[];
  readonly pause: readonly string[];
  readonly resume: readonly string[];
  // The count is of rows: a group cleared whole is one.
  readonly clear: { readonly ids: readonly string[]; readonly count: number };
}

export interface ScopeWords {
  readonly start: string;
  readonly commands: Readonly<Record<AllCommand, string>>;
  readonly clear: string;
  readonly question: (count: number) => string;
}

const question = (count: number): string => `Clear ${formatCount(count)} completed`;

export const ALL_WORDS: ScopeWords = {
  start: 'Start all',
  commands: { pause: 'Pause all', resume: 'Resume all' },
  clear: 'Clear completed',
  question,
};

export const MATCHING_WORDS: ScopeWords = {
  start: 'Start matching',
  commands: { pause: 'Pause matching', resume: 'Resume matching' },
  clear: 'Clear matching',
  question,
};

// A site is named only where it says all that the buttons act on.
export function wordsOf({
  site,
  narrowed,
}: {
  readonly site: LinkPlace | null;
  // By a kind or a search.
  readonly narrowed: boolean;
}): ScopeWords {
  if (narrowed || site === LinkPlace.Other) return MATCHING_WORDS;
  if (site === null) return ALL_WORDS;
  const name = LINK_PLACE_NAME[site];
  return {
    start: `Start ${name}`,
    commands: { pause: `Pause ${name}`, resume: `Resume ${name}` },
    clear: `Clear ${name}`,
    question: (count) => `${question(count)} from ${name}`,
  };
}

const shownOf = (entry: ListEntry): readonly Download[] =>
  entry.kind === 'download' ? [entry.download] : entry.shown;

const isCompleted = ({ status }: Download): boolean => status === DownloadStatus.Completed;

const idsOf = (downloads: readonly Download[]): string[] => downloads.map(({ id }) => id);

// A group shown whole leaves only whole, or its "5/80" would turn into "0/75" under the person; of
// one shown in part, what is shown goes.
function clearedOf(entry: ListEntry): { ids: string[]; count: number } {
  if (entry.kind === 'group' && entry.shown.length < entry.files.length) {
    const ids = idsOf(entry.shown.filter(isCompleted));
    return { ids, count: ids.length };
  }
  return entryCompleted(entry) ? { ids: idsOf(shownOf(entry)), count: 1 } : { ids: [], count: 0 };
}

export function scopeActions(kept: readonly ListEntry[]): ScopeActions {
  const downloads = kept.flatMap(shownOf);
  const idsWhere = (applies: (status: DownloadStatus) => boolean) =>
    idsOf(downloads.filter(({ status }) => applies(status)));
  const cleared = kept.map(clearedOf);
  return {
    start: idsWhere((status) => status === DownloadStatus.Ready),
    pause: idsWhere(canPause),
    resume: idsWhere((status) => status === DownloadStatus.Paused),
    clear: {
      ids: cleared.flatMap(({ ids }) => ids),
      count: cleared.reduce((sum, { count }) => sum + count, 0),
    },
  };
}

// `whole`: nothing in the scope to pause or resume while Scia itself is paused, and the button is
// the way out of that pause, for the whole list.
export function scopedCommand(
  { pause, resume }: ScopeActions,
  paused: boolean,
): { readonly command: AllCommand; readonly whole: boolean } | undefined {
  if (pause.length > 0) return { command: AllCommand.Pause, whole: false };
  if (resume.length > 0) return { command: AllCommand.Resume, whole: false };
  return paused ? { command: AllCommand.Resume, whole: true } : undefined;
}
