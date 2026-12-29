import { expect, it } from 'vitest';
import page from '../../index.html?raw';

const policy =
  new DOMParser()
    .parseFromString(page, 'text/html')
    .querySelector('meta[http-equiv="Content-Security-Policy"]')
    ?.getAttribute('content') ?? '';

// Zod asks for eval, and is told not to (`zod-jitless.ts`): never by a looser policy (#61, #356).
it('lets the page run its own files alone, and compile no text', () => {
  const directives = new Map(
    policy.split(';').map((directive) => {
      const [name = '', ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );
  expect(directives.get('default-src')).toEqual(["'self'"]);
  expect([...directives.keys()].filter((name) => name.startsWith('script-src'))).toEqual([]);
  expect(policy).not.toMatch(/unsafe-eval/);
});
