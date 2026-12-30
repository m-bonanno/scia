import { describe, expect, it } from 'vitest';
import { cutBeforeItsEnd, utf8Length, withoutTrailing, drawnCharactersOf } from './text.ts';

describe('cutBeforeItsEnd', () => {
  const FAMILY = '\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67';
  const END = { length: 5, bytes: 10 };

  it('keeps a text that fits, by both measures', () => {
    expect(cutBeforeItsEnd('citt\u00e0', { length: 5, bytes: 6 }, END)).toBe('citt\u00e0');
    expect(cutBeforeItsEnd('', { length: 5, bytes: 6 }, END)).toBe('');
  });

  it('cuts one too long by either before its end, no space left beside the cut', () => {
    expect(cutBeforeItsEnd('Holiday films Day 2', { length: 14, bytes: 99 }, END)).toBe(
      'Holiday\u2026Day 2',
    );
    // Two bytes a letter, three the cut.
    expect(cutBeforeItsEnd('\u0436'.repeat(20), { length: 99, bytes: 23 }, END)).toBe(
      `${'\u0436'.repeat(5)}\u2026${'\u0436'.repeat(5)}`,
    );
  });

  it('never cuts inside a character, on either side', () => {
    const text = `ab${FAMILY}cdefgh${FAMILY}ij`;

    expect(cutBeforeItsEnd(text, { length: 9, bytes: 99 }, END)).toBe('ab\u2026ij');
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

describe('drawnCharactersOf', () => {
  it('gives each character as a person sees it, however many code units it takes', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    expect([...drawnCharactersOf(`ae\u0301${family}`)]).toEqual(['a', 'e\u0301', family]);
  });
});
