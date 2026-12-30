import { describe, expect, it } from 'vitest';
import {
  compactSegments,
  downloadedBytes,
  isComplete,
  positionOf,
  remainingBytes,
  type Segment,
  splitLargest,
} from './segments.ts';

function covers(segments: readonly Segment[], totalBytes: number): boolean {
  let expectedStart = 0;
  for (const segment of segments) {
    if (segment.start !== expectedStart || segment.end <= segment.start) return false;
    expectedStart = segment.end;
  }
  return expectedStart === totalBytes;
}

describe('splitLargest', () => {
  it('hands over the second half of what the busiest range still has to fetch', () => {
    const segments: Segment[] = [
      { start: 0, end: 100, downloaded: 100 },
      { start: 100, end: 300, downloaded: 40 },
    ];
    expect(splitLargest(segments, 10)).toEqual({
      index: 1,
      shrunk: { start: 100, end: 220, downloaded: 40 },
      added: { start: 220, end: 300, downloaded: 0 },
    });
  });

  it('keeps every byte of the file in exactly one range', () => {
    const segments: Segment[] = [
      { start: 0, end: 500, downloaded: 0 },
      { start: 500, end: 1000, downloaded: 0 },
    ];
    const split = splitLargest(segments, 1);
    expect(split).toBeDefined();
    const after = segments
      .map((segment, index) => (index === split!.index ? split!.shrunk : segment))
      .concat(split!.added)
      .sort((a, b) => a.start - b.start);
    expect(covers(after, 1000)).toBe(true);
  });

  it('does not split a range too small to be worth a new connection', () => {
    expect(splitLargest([{ start: 0, end: 30, downloaded: 11 }], 10)).toBeUndefined();
    expect(splitLargest([], 10)).toBeUndefined();
  });
});

describe('compactSegments', () => {
  it('joins a finished range to the one after it, whatever order they come in', () => {
    const segments: Segment[] = [
      { start: 220, end: 300, downloaded: 10 },
      { start: 0, end: 100, downloaded: 100 },
      { start: 100, end: 220, downloaded: 120 },
    ];
    expect(compactSegments(segments)).toEqual([{ start: 0, end: 300, downloaded: 230 }]);
  });

  it('keeps apart the ranges with a gap still to fetch between them', () => {
    const segments: Segment[] = [
      { start: 0, end: 100, downloaded: 40 },
      { start: 100, end: 200, downloaded: 100 },
    ];
    expect(compactSegments(segments)).toEqual(segments);
  });

  // What is left of a range that went back to the one it was cut from (#870).
  it('leaves out an empty range, at the end of the file or where another starts', () => {
    const whole = { start: 0, end: 300, downloaded: 40 };
    const atTheEnd = { start: 300, end: 300, downloaded: 0 };
    expect(compactSegments([whole, atTheEnd])).toEqual([whole]);
    expect(compactSegments([atTheEnd, whole])).toEqual([whole]);

    const first = { start: 0, end: 100, downloaded: 40 };
    const second = { start: 100, end: 300, downloaded: 10 };
    const between = { start: 100, end: 100, downloaded: 0 };
    expect(compactSegments([first, between, second])).toEqual([first, second]);
    expect(compactSegments([first, second, between])).toEqual([first, second]);
  });
});

describe('progress of a set of segments', () => {
  it('says what a segment still needs, and from which byte', () => {
    const segment: Segment = { start: 10, end: 20, downloaded: 4 };
    expect(remainingBytes(segment)).toBe(6);
    expect(positionOf(segment)).toBe(14);
  });

  it('sums what is on disk and knows when nothing is left', () => {
    const segments: Segment[] = [
      { start: 0, end: 10, downloaded: 10 },
      { start: 10, end: 20, downloaded: 4 },
    ];
    expect(downloadedBytes(segments)).toBe(14);
    expect(isComplete(segments)).toBe(false);
    expect(isComplete([{ start: 0, end: 10, downloaded: 10 }])).toBe(true);
    expect(isComplete([])).toBe(true);
  });
});
