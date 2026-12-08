import { describe, expect, it } from 'vitest';
import { paced, type Pacing, type Shot } from './pace.ts';

const PACING: Pacing = { frameMs: 100, openingMs: 1_000, closingMs: 2_000, longestMs: 10_000 };

// As `performance.now()` times a real film: seconds after the process started.
const BEGUN_AT = 12_345;

// A capture every `everyMs` from the film's start to `lastMs` after it, each named by how long
// after the start it was taken.
function filmed(lastMs: number, everyMs: number): Shot<number>[] {
  const shots: Shot<number>[] = [];
  for (let after = 0; after < lastMs; after += everyMs) {
    shots.push({ picture: after, at: BEGUN_AT + after });
  }
  shots.push({ picture: lastMs, at: BEGUN_AT + lastMs });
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

  it('show the settled page in place of a frame kept less than a frame before it', () => {
    const frames = paced(filmed(5_050, 50), PACING);

    expect(frames.at(-1)).toEqual({ picture: 5_050, ms: PACING.closingMs });
    expect(frames.at(-2)?.picture).toBe(4_900);
    expect(frames.slice(1, -1).every((frame) => frame.ms >= PACING.frameMs)).toBe(true);
  });

  it('play faster, all alike, when the film is longer than the loop leaves room for', () => {
    const frames = paced(filmed(7_300, 50), PACING);

    expect(lengthOf(frames)).toBeLessThanOrEqual(PACING.longestMs);
    // Faster only as much as the room asks: 7 s of room for 7.3 s filmed.
    expect(lengthOf(frames)).toBeGreaterThan(PACING.longestMs - 200);
    // Still the film from its first picture to the page settled, held as long, and no frame
    // between them shorter than a viewer tells apart.
    expect(frames[0]?.picture).toBe(0);
    expect(frames.at(-1)).toEqual({ picture: 7_300, ms: PACING.closingMs });
    expect(frames.slice(1, -1).every((frame) => frame.ms >= PACING.frameMs)).toBe(true);
  });

  it('keep their order and spacing when played faster', () => {
    const frames = paced(filmed(14_000, 40), PACING);

    const pictures = frames.map((frame) => frame.picture);
    expect(pictures).toEqual([...pictures].sort((a, b) => a - b));
    expect(frames.slice(1, -1).every((frame) => frame.ms >= PACING.frameMs)).toBe(true);
    expect(lengthOf(frames)).toBeLessThanOrEqual(PACING.longestMs);
  });

  // A loop no longer than its opening and closing leaves no room for the film: scaled by a room
  // of zero or less, its frames would all land on the first, or play reversed.
  it('are refused for a loop that leaves no room between its first picture and its last', () => {
    for (const longestMs of [PACING.openingMs + PACING.closingMs, 2_000]) {
      expect(() => paced(filmed(5_000, 50), { ...PACING, longestMs })).toThrow(RangeError);
    }
  });
});
