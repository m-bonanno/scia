import type { GrowthRule, Segment } from '@scia/core';
import type { RemoteSource } from '../remote-source.ts';

// A download opens each step as soon as the one before it is served, whatever the speed and the
// limit: for the specs that need its connections and are not about how it comes to them.
export const EVERY_STEP: GrowthRule = { settleMs: 0, measureMs: 0, gain: 0, secondsLeft: 0 };

export interface AskedRange {
  readonly url: string;
  readonly start: number;
  readonly end: number;
  // On `performance.now()`.
  readonly at: number;
  // The bodies open as it was asked, itself included.
  readonly among: number;
}

export interface CountingSource extends RemoteSource {
  // The bodies open now, and the most there were at once: each from its `open` to the end of its
  // reading. Counted on the engine's side, since a host may receive a request before it lets go of
  // the one the same connection has just ended.
  readonly now: number;
  readonly most: number;
  readonly asked: readonly AskedRange[];
}

export function countingSource(source: RemoteSource): CountingSource {
  let now = 0;
  let most = 0;
  const asked: AskedRange[] = [];
  return {
    get now() {
      return now;
    },
    get most() {
      return most;
    },
    asked,
    probe: (...wanted) => source.probe(...wanted),
    open: async (...wanted) => {
      now += 1;
      most = Math.max(most, now);
      const range = wanted[2];
      if (range !== null) {
        asked.push({
          url: wanted[0],
          start: range.start,
          end: range.end,
          at: performance.now(),
          among: now,
        });
      }
      let body: AsyncIterable<Uint8Array>;
      try {
        body = await source.open(...wanted);
      } catch (error) {
        now -= 1;
        throw error;
      }
      return (async function* () {
        try {
          yield* body;
        } finally {
          now -= 1;
        }
      })();
    },
  };
}

// A file in this many ranges that together cover it, as an earlier run may leave it.
export function inParts(totalBytes: number, count: number): Segment[] {
  return Array.from({ length: count }, (_, index) => ({
    start: Math.floor((totalBytes * index) / count),
    end: Math.floor((totalBytes * (index + 1)) / count),
    downloaded: 0,
  }));
}
