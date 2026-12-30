import { describe, expect, it } from 'vitest';
import { scrollInSight } from './scroll-in-sight.ts';

describe('scrollInSight (#900)', () => {
  // An area of 300 over a row of 1000: the fade is 40 at each side.
  const from = (left: number, scroll: number, width = 100) =>
    scrollInSight({ left, width, scroll, area: 300, row: 1000 });

  it.each([
    ['stays, for a chip clear of both fades', 200, 140, 140],
    ['goes back by the least, for one before', 200, 400, 160],
    ['goes back also for one under the fade', 200, 170, 160],
    ['goes on by the least, for one after', 500, 0, 340],
    ['goes on also for one under the fade', 500, 330, 340],
    ['stops at the start', 10, 200, 0],
    ['stops at the end', 900, 0, 700],
  ])('%s', (_, left, scroll, expected) => {
    expect(from(left, scroll)).toBe(expected);
  });

  it('shows where a chip begins, when it is wider than the area', () => {
    expect(from(500, 0, 290)).toBe(460);
  });

  it('leaves a row that fits where it is', () => {
    expect(scrollInSight({ left: 100, width: 50, scroll: 0, area: 300, row: 200 })).toBe(0);
  });
});
