import { describe, expect, it } from 'vitest';
import { placesOf } from './stack.ts';

describe('placesOf', () => {
  it('says where an error was thrown, by function and place in Scia’s own file, with no folder', () => {
    const stack = [
      "Error: EPERM: operation not permitted, open 'C:\\Users\\ada\\Scia\\state.json'",
      '    at async read (C:\\Users\\ada\\Scia\\app.asar\\dist\\main.cjs:12:3)',
      '    at /home/ada/scia/main.cjs:40:11',
      '    at new Promise (<anonymous>)',
      '    at node:internal/main:9:1',
    ].join('\n');

    expect(placesOf(stack)).toEqual([
      'async read main.cjs:12:3',
      'main.cjs:40:11',
      'node:internal/main:9:1'.split('/').at(-1),
    ]);
  });

  it('keeps the first eight', () => {
    expect(placesOf('    at f (/a/b.js:1:1)\n'.repeat(20))).toHaveLength(8);
  });

  it('finds none in an error with no stack', () => {
    expect(placesOf('')).toEqual([]);
  });
});
