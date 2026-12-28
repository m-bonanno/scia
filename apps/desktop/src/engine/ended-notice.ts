import type { RowAsked } from '@scia/contracts/bridge';
import { LOCALE } from '@scia/contracts/locale';
import { splitExtension } from '@scia/core';
import { type Ended, Ending } from './ended-downloads.ts';

export interface EndedNotice {
  readonly title: string;
  readonly body: string;
}

export interface EndedNoticeContext {
  // Nothing is running or waiting any more, and the window was put away: Scia is idle in the
  // tray, and nothing else would say so.
  readonly lastOfHiddenScia: boolean;
}

// What the system shows under a notification's title: Microsoft's documentation gives "up to
// 4 lines (combined)" for the kind of notification Electron asks for. The body is composed
// within them, so that nothing it has to say depends on where the system cuts — which, like
// the number itself, nobody has seen (#13).
const BODY_LINES = 4;
// A name longer than this is cut, not left to wrap onto the next line. Forty characters are
// a line for narrow letters; wide ones, and a larger text size, take more (#13).
const LINE_CHARS = 40;
// How much of a name is kept before its extension when it is cut. For an episode or a part
// that is what tells it from the next; for a name that ends in its codec it is not (#13).
const KEPT_STEM_END_CHARS = 10;
// A character as a person sees it: an emoji, a flag, a letter with its accent. A cut counted
// in the units of the text would leave half of one. The contract's locale, not the machine's:
// the same name is cut the same way everywhere.
const graphemes = new Intl.Segmenter(LOCALE, { granularity: 'grapheme' });
const charactersOf = (text: string) => Array.from(graphemes.segment(text), (part) => part.segment);
const FAILED_MARK = 'Failed: ';
// True after a failure, and with a paused download still in the list.
const NOTHING_ELSE = 'Nothing else is downloading.';
export const STILL_IN_TRAY = 'Scia is still in the system tray.';
const IDLE_LINES = [NOTHING_ELSE, STILL_IN_TRAY];

const grouped = (count: number) => count.toLocaleString(LOCALE);

function counted(count: number, what: string): string {
  return `${grouped(count)} ${count === 1 ? 'download' : 'downloads'} ${what}`;
}

function titleOf(completed: number, failed: number): string {
  if (completed + failed === 1) return completed === 1 ? 'Download completed' : 'Download failed';
  if (failed === 0) return counted(completed, 'completed');
  if (completed === 0) return counted(failed, 'failed');
  return `${counted(completed, 'completed')}, ${grouped(failed)} failed`;
}

const SEPARATOR = ' · ';

// A group's count is whole on its line: its name is cut to leave room for it (#214).
function countOf(files: NonNullable<Ended['files']>): string {
  if (files.failed > 0)
    return `${SEPARATOR}${grouped(files.failed)} of ${grouped(files.count)} failed`;
  return `${SEPARATOR}${grouped(files.count)} ${files.count === 1 ? 'file' : 'files'}`;
}

function lineOf(ended: Ended, room: number): string {
  const count = ended.files === null ? '' : countOf(ended.files);
  return `${onOneLine(ended.fileName, room - count.length)}${count}`;
}

function onOneLine(name: string, room: number): string {
  const whole = charactersOf(name);
  if (whole.length <= room) return name;
  const { stem, extension } = splitExtension(name);
  const end = [...charactersOf(stem).slice(-KEPT_STEM_END_CHARS), ...charactersOf(extension)];
  return [...whole.slice(0, room - end.length - 1), '…', ...end].join('');
}

// What the system's notification says of the downloads that ended together. "Completed" is the
// word their rows use; why one failed is said on its row, where that text lives.
export function endedNotice(ended: readonly Ended[], context: EndedNoticeContext): EndedNotice {
  const failed = ended.filter((download) => download.ending === Ending.Failed);
  const completed = ended.filter((download) => download.ending === Ending.Completed);
  // Among downloads that completed, the ones that failed are what the person has to look at:
  // first, and marked, so that one that failed is never passed over for one that completed.
  const mixed = failed.length > 0 && completed.length > 0;
  const names = [
    ...failed.map((download) =>
      mixed
        ? `${FAILED_MARK}${lineOf(download, LINE_CHARS - FAILED_MARK.length)}`
        : lineOf(download, LINE_CHARS),
    ),
    ...completed.map((download) => lineOf(download, LINE_CHARS)),
  ];
  const idle = context.lastOfHiddenScia ? IDLE_LINES : [];
  const room = BODY_LINES - idle.length;
  const named =
    names.length <= room
      ? names
      : [...names.slice(0, room - 1), `and ${grouped(names.length - (room - 1))} more`];
  return {
    title: titleOf(completed.length, failed.length),
    body: [...named, ...idle].join('\n'),
  };
}

// Where a click on the notification leads: the first it names, one that failed before the others.
export function rowOfEnded(ended: readonly Ended[]): RowAsked | null {
  const first = ended.find((download) => download.ending === Ending.Failed) ?? ended[0];
  if (first === undefined) return null;
  return { kind: first.files === null ? 'download' : 'group', id: first.id };
}
