import { pastedIn } from './pasted.ts';

const startsWith = (whole: readonly string[], start: readonly string[]) =>
  start.every((item, index) => whole[index] === item);

// What the field holds once the engine answered the text `sent`, `answer` being what it left of
// it, while the field holds `now`; null when an edit reached into the text sent.
export function fieldAfterAdd(sent: string, now: string, answer: string): string | null {
  if (now === sent) return answer;
  if (!now.startsWith(sent)) return null;
  const rest = now.slice(sent.length);
  // Text glued after the last link is part of it unless the field reads that link unchanged: a
  // glued `,` or `<` ends it, a glued `2` makes another link.
  const tail = /\S*$/.exec(sent)?.[0] ?? '';
  const before = pastedIn(tail);
  const after = pastedIn(tail + (/^\S*/.exec(rest)?.[0] ?? ''));
  if (!startsWith(after.links, before.links) || !startsWith(after.magnets, before.magnets)) {
    return null;
  }
  if (answer === '') return rest.trimStart();
  if (!/\s$/.test(answer) && !/^\s/.test(rest)) {
    return answer + (/\s*$/.exec(sent)?.[0] ?? '') + rest;
  }
  return answer + rest;
}
