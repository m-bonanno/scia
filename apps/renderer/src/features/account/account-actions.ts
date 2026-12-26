import type { AccountMagnet, SavedLink } from '@scia/contracts';
import { MagnetStage } from '@scia/core';
import { rowKeyOf } from '@/features/downloads/row-place.ts';
import { ownRow, type ShownRow } from '@/features/downloads/selection.ts';
import { formatCount } from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';

// What the page draws a row for, and whether Scia's list has it.
export type AccountItem = { readonly key: string; readonly listed: boolean } & (
  | { readonly magnet: AccountMagnet; readonly saved?: undefined }
  | { readonly saved: SavedLink; readonly magnet?: undefined }
);

export const magnetKey = (id: number) => rowKeyOf('magnet', String(id));
export const linkKey = (link: string) => rowKeyOf('link', link);

export const accountRow = ({ magnet, saved }: AccountItem): ShownRow =>
  magnet === undefined ? ownRow('link', saved.link) : ownRow('magnet', String(magnet.id));

// Magnets by the service's ids, and links by themselves: each kind is a request of its own.
export interface OnAccount {
  readonly magnets: readonly number[];
  readonly links: readonly string[];
}

export const countOn = ({ magnets, links }: OnAccount): number => magnets.length + links.length;

// What each action of the page's bar would act on, of the rows selected.
export interface AccountActions {
  readonly take: OnAccount;
  readonly restart: OnAccount;
  readonly remove: OnAccount;
  // Magnets in Scia's list, which a deletion leaves out.
  readonly kept: number;
}

export function accountActions(selected: readonly AccountItem[]): AccountActions {
  const free = selected.filter(({ listed }) => !listed);
  const magnetsIn = (stage?: MagnetStage) =>
    free.flatMap(({ magnet }) =>
      magnet !== undefined && (stage === undefined || magnet.stage === stage) ? [magnet.id] : [],
    );
  const linksOf = (items: readonly AccountItem[]) =>
    items.flatMap(({ saved }) => (saved === undefined ? [] : [saved.link]));
  return {
    take: { magnets: magnetsIn(MagnetStage.Ready), links: linksOf(free) },
    restart: { magnets: magnetsIn(MagnetStage.Failed), links: [] },
    // A saved link is a bookmark: it goes also while its download is in the list.
    remove: { magnets: magnetsIn(), links: linksOf(selected) },
    kept: selected.filter(({ magnet, listed }) => magnet !== undefined && listed).length,
  };
}

export function deleteQuestion(count: number, kept: number): string {
  return kept === 0
    ? `Delete ${formatCount(count)} from ${SERVICE_NAME.alldebrid}`
    : `Delete ${formatCount(count)}, not the ${formatCount(kept)} in Scia’s list`;
}

export type AccountAction = 'take' | 'restart' | 'remove';

// What became of the rows one press named: `why` is said of a request that failed whole, or of the
// one row a press of its own named.
export interface Outcome {
  readonly done: number;
  readonly refused: number;
  readonly why: string | null;
}

// One press on some rows of a kind, by what names them.
export type ActOn<T> = (named: readonly T[]) => Promise<Outcome>;

export const NOT_ASKED: Outcome = { done: 0, refused: 0, why: null };

export const together = (a: Outcome, b: Outcome): Outcome => ({
  done: a.done + b.done,
  refused: a.refused + b.refused,
  why: a.why ?? b.why,
});

const DONE: Readonly<Record<AccountAction, (n: string) => string>> = {
  take: (n) => `Added ${n} to Scia’s list.`,
  restart: (n) => `Started ${n} again on ${SERVICE_NAME.alldebrid}.`,
  remove: (n) => `Deleted ${n} from ${SERVICE_NAME.alldebrid}.`,
};
const NOT_DONE: Readonly<Record<AccountAction, string>> = {
  take: 'added to Scia’s list',
  restart: 'started again',
  remove: `deleted from ${SERVICE_NAME.alldebrid}`,
};

export function doneSentence(action: AccountAction, done: number): string | null {
  return done === 0 ? null : DONE[action](formatCount(done));
}

export function refusedSentence(
  action: AccountAction,
  { done, refused, why }: Outcome,
): string | null {
  if (refused === 0) return null;
  if (done + refused === 1 && why !== null) return why;
  const few = `${formatCount(refused)} of ${formatCount(done + refused)}`;
  return [
    `${few} ${refused === 1 ? 'was' : 'were'} not ${NOT_DONE[action]}, and ${refused === 1 ? 'stays' : 'stay'} selected.`,
    ...(why === null ? [] : [why]),
  ].join(' ');
}
