import { formatCount } from '@/lib/format.ts';

// What the status region says of the selection and of what the bar did (#411).
export type BarAction = 'start' | 'pause' | 'resume' | 'retry' | 'remove';

// The engine's answers to one press, summed over the kinds of row it sent.
export interface Acted {
  readonly count: number;
  readonly unfinished: number;
}

export function countOf(n: number, noun: string): string {
  return `${formatCount(n)} ${n === 1 ? noun : `${noun}s`}`;
}

// How many rows the list shows under a search or a kind (#489).
export function matchSentence(n: number): string {
  if (n === 0) return 'No downloads match.';
  return `${countOf(n, 'download')} ${n === 1 ? 'matches' : 'match'}.`;
}

export function selectedSentence(n: number): string {
  return n === 0 ? 'None selected' : `${formatCount(n)} selected`;
}

const DONE: Readonly<Record<Exclude<BarAction, 'remove'>, string>> = {
  start: 'Started',
  pause: 'Paused',
  resume: 'Resumed',
  retry: 'Retrying',
};

// Nothing is said when the engine acted on none: the rows moved on meanwhile, and the list says it.
export function actionSentence(action: BarAction, { count, unfinished }: Acted): string | null {
  if (count === 0) return null;
  if (action !== 'remove') return `${DONE[action]} ${countOf(count, 'download')}.`;
  const removed = `Removed ${formatCount(count)} from the list`;
  return unfinished > 0
    ? `${removed}, ${formatCount(unfinished)} unfinished deleted.`
    : `${removed}.`;
}

export function copiedSentence(n: number): string {
  return `Copied ${countOf(n, 'name')}.`;
}
