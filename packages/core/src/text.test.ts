import { describe, expect, it } from 'vitest';
import { cutToFit, utf8Length, withoutTrailing } from './text.ts';

describe('cutToFit', () => {
  const FAMILY = '\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67';

  it('keeps a text that fits, by both measures', () => {
    expect(cutToFit('citt\u00e0', { length: 5, bytes: 6 })).toBe('citt\u00e0');
    expect(cutToFit('', { length: 5, bytes: 6 })).toBe('');
  });

  it('ends before the character that goes past either', () => {
    expect(cutToFit('citt\u00e0', { length: 4, bytes: 99 })).toBe('citt');
    expect(cutToFit('citt\u00e0', { length: 99, bytes: 5 })).toBe('citt');
    expect(cutToFit(`a${FAMILY}`, { length: FAMILY.length, bytes: 99 })).toBe('a');
  });

  it('cuts a character too long by itself between those it is made of', () => {
    expect(cutToFit(FAMILY, { length: 4, bytes: 99 })).toBe('\ud83d\udc68\u200d');
  });
});

describe('utf8Length', () => {
  it('counts what a disk of Linux counts', () => {
    expect(['abc', '\u00e0', '\u6620\u753b', '\ud83d\ude00'].map(utf8Length)).toEqual([3, 2, 6, 4]);
  });
});

describe('withoutTrailing', () => {
  it('drops the run of the given characters a text ends with, in any order', () => {
    expect(withoutTrailing('report. . ', '. ')).toBe('report');
    expect(withoutTrailing('see (https://example.com/a.zip).', '.)')).toBe(
      'see (https://example.com/a.zip',
    );
  });

  it('keeps those characters anywhere but at the end', () => {
    expect(withoutTrailing('.a.b c', '. ')).toBe('.a.b c');
  });

  it('leaves nothing of a text made of them alone, and an empty text empty', () => {
    expect(withoutTrailing(' .. ', '. ')).toBe('');
    expect(withoutTrailing('', '. ')).toBe('');
  });
});
