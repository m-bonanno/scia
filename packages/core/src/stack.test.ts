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

  it('finds none in what is no place, and names no folder that has brackets', () => {
    const stack = [
      '    at eval (eval at run (C:\\ada\\x.js:1:2), <anonymous>:1:1)',
      '    at C:\\ada (work)\\server.cjs:4:5',
      '    at read (C:\\ada (work)\\server.cjs:6:7)',
      'server.cjs:8:9',
    ].join('\n');

    expect(placesOf(stack)).toEqual(['server.cjs:4:5', 'read server.cjs:6:7']);
  });

  // An error's message, which a host can have written, stands in its stack (#383).
  it('takes no time over a long hostile line', () => {
    const started = Date.now();
    for (const part of ['. (.', '/', ' (', ':1', ' ', 'a'])
      placesOf(`    at ${part.repeat(100_000)}`);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('finds none in an error with no stack', () => {
    expect(placesOf('')).toEqual([]);
  });
});
