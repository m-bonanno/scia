// Case and accents ignored: "cafe" finds "Café", and "café" finds "Cafe".
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// What a person typed in a search, as the words `matchesWords` looks for.
export const searchWords = (typed: string): string[] =>
  fold(typed)
    .split(/\s+/)
    .filter((word) => word !== '');

// Whether each word is in one of the texts.
export function matchesWords(texts: readonly string[], words: readonly string[]): boolean {
  const folded = texts.map(fold);
  return words.every((word) => folded.some((text) => text.includes(word)));
}
