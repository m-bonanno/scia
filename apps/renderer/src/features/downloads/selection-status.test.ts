import { describe, expect, it } from 'vitest';
import { formatCount } from '@/lib/format.ts';
import {
  actionSentence,
  allSentence,
  copiedSentence,
  countOf,
  matchSentence,
  selectedSentence,
  startedNowSentence,
} from './selection-status.ts';

// Grouped as the locale groups it: `1,000` in en-US.
const thousand = formatCount(1000);

describe('countOf (#411)', () => {
  it('says one thing in the singular and any other count in the plural, grouped', () => {
    expect(countOf(1, 'download')).toBe('1 download');
    expect(countOf(0, 'download')).toBe('0 downloads');
    expect(countOf(2, 'file')).toBe('2 files');
    expect(countOf(1000, 'file')).toBe(`${thousand} files`);
  });
});

describe('selectedSentence (#411)', () => {
  it('says how many are selected, or that none is', () => {
    expect(selectedSentence(0)).toBe('None selected');
    expect(selectedSentence(1)).toBe('1 selected');
    expect(selectedSentence(1000)).toBe(`${thousand} selected`);
  });
});

describe('actionSentence (#411)', () => {
  it.each([
    ['pause', 1, 'Paused 1 download.'],
    ['pause', 3, 'Paused 3 downloads.'],
    ['resume', 1, 'Resumed 1 download.'],
    ['resume', 2, 'Resumed 2 downloads.'],
    ['start', 1, 'Started 1 download.'],
    ['start', 2, 'Started 2 downloads.'],
    ['retry', 1, 'Retrying 1 download.'],
    ['retry', 1000, `Retrying ${thousand} downloads.`],
    ['remove', 1, 'Removed 1 from the list.'],
    ['remove', 1000, `Removed ${thousand} from the list.`],
  ] as const)('says what %s did to %d', (action, count, sentence) => {
    expect(actionSentence(action, { count, unfinished: 0 })).toBe(sentence);
  });

  it('says how many unfinished downloads a removal deleted', () => {
    expect(actionSentence('remove', { count: 5, unfinished: 3 })).toBe(
      'Removed 5 from the list, 3 unfinished deleted.',
    );
    expect(actionSentence('remove', { count: 1000, unfinished: 1000 })).toBe(
      `Removed ${thousand} from the list, ${thousand} unfinished deleted.`,
    );
  });

  it.each(['pause', 'resume', 'start', 'retry', 'remove'] as const)(
    'says nothing when %s acted on none',
    (action) => {
      expect(actionSentence(action, { count: 0, unfinished: 0 })).toBeNull();
    },
  );
});

describe('allSentence (#648)', () => {
  it('says how many downloads were paused or resumed at once', () => {
    expect(allSentence('pause', 3)).toBe('Paused 3 downloads.');
    expect(allSentence('resume', 1)).toBe('Resumed 1 download.');
  });

  it('says it with none too: what is added waits from now on, or no longer', () => {
    expect(allSentence('pause', 0)).toBe('Paused.');
    expect(allSentence('resume', 0)).toBe('Resumed.');
  });
});

describe('the sentences of Start now (#492)', () => {
  it('says what the bar started, and how many went back to the queue', () => {
    expect(actionSentence('startNow', { count: 2, unfinished: 0, sentBack: 0 })).toBe(
      'Started 2 downloads.',
    );
    expect(actionSentence('startNow', { count: 1, unfinished: 0, sentBack: 1 })).toBe(
      'Started 1 download. 1 went back to the queue.',
    );
    expect(actionSentence('startNow', { count: 0, unfinished: 0, sentBack: 2 })).toBe(
      '2 went back to the queue.',
    );
    expect(actionSentence('startNow', { count: 0, unfinished: 0, sentBack: 0 })).toBeNull();
  });

  it("says nothing of a row's own start when nothing went back", () => {
    expect(startedNowSentence('film.mkv', [])).toBeNull();
    expect(startedNowSentence(null, [])).toBeNull();
  });

  it('names the row started and each download that went back, by name for one', () => {
    expect(startedNowSentence('film.mkv', ['setup.exe'])).toBe(
      'Started film.mkv. setup.exe went back to the queue.',
    );
    expect(startedNowSentence('film.mkv', ['a.bin', 'b.bin'])).toBe(
      'Started film.mkv. 2 went back to the queue.',
    );
  });

  it('says only what went back when the row did not start', () => {
    expect(startedNowSentence(null, ['setup.exe'])).toBe('setup.exe went back to the queue.');
  });
});

describe('copiedSentence (#411)', () => {
  it('says how many names were copied', () => {
    expect(copiedSentence(1)).toBe('Copied 1 name.');
    expect(copiedSentence(3)).toBe('Copied 3 names.');
  });
});

describe('matchSentence (#489)', () => {
  it('says how many rows a search shows, one and none included', () => {
    expect(matchSentence(12)).toBe('12 downloads match.');
    expect(matchSentence(1)).toBe('1 download matches.');
    expect(matchSentence(0)).toBe('No downloads match.');
  });
});
