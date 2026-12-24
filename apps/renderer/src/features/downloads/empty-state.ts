import type { FileKind } from '@scia/core';
import { Filter } from './filters.ts';
import { KIND_LABELS, KIND_NOUNS } from './narrowing.ts';
import { countOf } from './selection-status.ts';

export interface EmptyState {
  readonly title: string;
  readonly hint: string | null;
  // What its button undoes: the search's text, or the kind.
  readonly action: 'clear-search' | 'all-kinds' | null;
}

export interface Narrowed {
  // Trimmed.
  readonly text: string;
  readonly kind: FileKind | null;
  // How many rows match under the other status tab, when it holds some.
  readonly otherTab: { readonly tab: Filter; readonly count: number } | null;
}

const EMPTY: Readonly<Record<Filter, { readonly title: string; readonly hint: string }>> = {
  all: {
    title: 'No downloads',
    hint: 'Paste a link above, or press Ctrl+V anywhere in the window.',
  },
  active: { title: 'Nothing in progress', hint: 'Downloads you add show up here.' },
  // True before anything completed and after "Clear completed", whose files stay on the disk.
  completed: {
    title: 'No completed downloads',
    hint: 'Downloads show up here once they complete.',
  },
};

const NO_MATCH: Readonly<Record<Filter, (quoted: string) => string>> = {
  all: (quoted) => `No downloads match ${quoted}`,
  active: (quoted) => `Nothing in progress matches ${quoted}`,
  completed: (quoted) => `No completed downloads match ${quoted}`,
};

const verb = (count: number): string => (count === 1 ? 'matches' : 'match');

function otherTabSentence({
  tab,
  count,
}: {
  readonly tab: Filter;
  readonly count: number;
}): string {
  return tab === Filter.Completed
    ? `${countOf(count, 'completed download')} ${verb(count)}.`
    : `${countOf(count, 'download')} in progress ${verb(count)}.`;
}

const NONE_OF_KIND: Readonly<Record<Filter, (plural: string) => string>> = {
  all: (plural) => `No ${plural}`,
  active: (plural) => `No ${plural} in progress`,
  completed: (plural) => `No completed ${plural}`,
};

// What an empty list says (#489's product designer): with a search, what was searched and where
// else it matches; with a kind alone, that none is of it, and how many the other tab holds.
export function emptyState({
  filter,
  text,
  kind,
  otherTab,
}: Narrowed & { readonly filter: Filter }): EmptyState {
  if (text !== '') {
    const kindSentence = kind === null ? null : `Showing ${KIND_LABELS[kind]} only.`;
    const sentences = [otherTab === null ? null : otherTabSentence(otherTab), kindSentence].filter(
      (sentence) => sentence !== null,
    );
    return {
      title: NO_MATCH[filter](`“${text}”`),
      hint:
        sentences.length > 0
          ? sentences.join(' ')
          : 'Names and sites are searched, not whole links.',
      action: 'clear-search',
    };
  }
  if (kind !== null) {
    // Rows, as the tabs count them: a group is one, whatever files of the kind it has.
    return {
      title: NONE_OF_KIND[filter](`${KIND_NOUNS[kind]}s`),
      hint:
        otherTab === null
          ? null
          : otherTab.tab === Filter.Completed
            ? `${countOf(otherTab.count, 'completed download')}.`
            : `${countOf(otherTab.count, 'download')} in progress.`,
      action: 'all-kinds',
    };
  }
  return { ...EMPTY[filter], action: null };
}
