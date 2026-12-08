import { describe, expect, it } from 'vitest';
import { paced, type Pacing, type Shot } from './pace.ts';

const PACING: Pacing = { frameMs: 100, openingMs: 1_000, closingMs: 2_000, longestMs: 10_000 };

// A capture every `everyMs` from 0 to `lastMs`, each named by when it was taken.
function filmed(lastMs: number, everyMs: number): Shot<number>[] {
  const shots: Shot<number>[] = [];
  for (let at = 0; at < lastMs; at += everyMs) shots.push({ picture: at, at });
  shots.push({ picture: lastMs, at: lastMs });
  return shots;
}

const lengthOf = (frames: readonly { ms: number }[]) =>
  frames.reduce((sum, frame) => sum + frame.ms, 0);

describe('the frames of a filmed loop', () => {
  it('play as long as the page kept each one when the film fits the loop', () => {
    const frames = paced(filmed(5_000, 50), PACING);

    // The first picture held for the opening, the settled one for the closing.
    expect(lengthOf(frames)).toBeCloseTo(1_000 + 4_900 + 2_000);
    expect(frames.slice(1, -1).every((frame) => frame.ms === 100)).toBe(true);
  });

  it('play faster, all alike, when the film is longer than the loop leaves room for', () => {
    const frames = paced(filmed(7_300, 50), PACING);

    expect(lengthOf(frames)).toBeLessThanOrEqual(PACING.longestMs);
    // Faster only as much as the room asks: 7 s of room for 7.3 s filmed.
    expect(lengthOf(frames)).toBeGreaterThan(PACING.longestMs - 200);
    // Still the film from its first picture to the page settled, held as long.
    expect(frames[0]?.picture).toBe(0);
    expect(frames.at(-1)).toEqual({ picture: 7_300, ms: PACING.closingMs });
  });

  it('keep their order and spacing when played faster', () => {
    const frames = paced(filmed(14_000, 40), PACING);

    const pictures = frames.map((frame) => frame.picture);
    expect(pictures).toEqual([...pictures].sort((a, b) => a - b));
    expect(frames.slice(1, -1).every((frame) => frame.ms >= PACING.frameMs)).toBe(true);
    expect(lengthOf(frames)).toBeLessThanOrEqual(PACING.longestMs);
  });
});
