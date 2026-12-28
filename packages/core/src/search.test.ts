import { describe, expect, it } from 'vitest';
import { matchesWords, searchWords } from './search.ts';

describe('a search', () => {
  it('finds every word, in any of the texts, whatever its case and accents', () => {
    const texts = ['Un Café a Trieste', 'clip-02.mp4'];
    expect(matchesWords(texts, searchWords('  cafe  CLIP '))).toBe(true);
    expect(matchesWords(texts, searchWords('càfé'))).toBe(true);
    expect(matchesWords(texts, searchWords('cafe roma'))).toBe(false);
    expect(matchesWords(texts, searchWords(' '))).toBe(true);
  });
});
