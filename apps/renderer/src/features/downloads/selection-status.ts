import { formatCount } from '@/lib/format.ts';

// What the status region says of the selection and of what the bar did (#411).
export type BarAction = 'start' | 'startNow' | 'pause' | 'resume' | 'retry' | 'remove';

// The engine's answers to one press, summed over the kinds of row it sent.
export interface Acted {
  readonly count: number;
  readonly unfinished: number;
  // The running downloads Start now sent back to the queue's head (#492).
  readonly sentBack?: number;
}

export function countOf(n: number, noun: string): string {
  return `${formatCount(n)} ${n === 1 ? noun : `${noun}s`}`;
}

// How many rows the list shows under a search or a kind (#489).
export function matchSentence(n: number): string {
  if (n === 0) return 'No downloads match.';
  return `${countOf(n, 'download')} ${n === 1 ? 'matches' : 'match'}.`;
}

// The chip of a site that turned itself off, its last row gone from what the list shows (#900).
export const SITE_OFF = 'Site filter turned off.';

export function selectedSentence(n: number): string {
  return n === 0 ? 'None selected' : `${formatCount(n)} selected`;
}

const DONE: Readonly<Record<Exclude<BarAction, 'remove' | 'startNow'>, string>> = {
  start: 'Started',
  pause: 'Paused',
  resume: 'Resumed',
  retry: 'Retrying',
};

// Nothing is said when the engine acted on none: the rows moved on meanwhile, and the list says it.
export function actionSentence(
  action: BarAction,
  { count, unfinished, sentBack = 0 }: Acted,
): string | null {
  if (action === 'startNow') {
    return joined([
      count === 0 ? null : `Started ${countOf(count, 'download')}.`,
      wentBack(sentBack),
    ]);
  }
  if (count === 0) return null;
  if (action !== 'remove') return `${DONE[action]} ${countOf(count, 'download')}.`;
  const removed = `Removed ${formatCount(count)} from the list`;
  return unfinished > 0
    ? `${removed}, ${formatCount(unfinished)} unfinished deleted.`
    : `${removed}.`;
}

// "Pause all" and "Resume all" (#648): said with none too, as what is added waits from then on, or
// no longer.
export function allSentence(action: 'pause' | 'resume', count: number): string {
  return actionSentence(action, { count, unfinished: 0 }) ?? `${DONE[action]}.`;
}

const wentBack = (n: number): string | null =>
  n === 0 ? null : `${formatCount(n)} went back to the queue.`;

const joined = (parts: readonly (string | null)[]): string | null => {
  const said = parts.filter((part) => part !== null);
  return said.length === 0 ? null : said.join(' ');
};

// A row's own Start now, said only when downloads went back: they changed elsewhere in the list,
// out of the person's sight (WCAG 4.1.3). `started` is null when the row did not start after all.
export function startedNowSentence(
  started: string | null,
  sentBack: readonly string[],
): string | null {
  if (sentBack.length === 0) return null;
  const back =
    sentBack.length === 1
      ? `${sentBack[0] ?? ''} went back to the queue.`
      : wentBack(sentBack.length);
  return joined([started === null ? null : `Started ${started}.`, back]);
}

export function copiedSentence(n: number): string {
  return `Copied ${countOf(n, 'name')}.`;
}
