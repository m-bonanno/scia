import { beforeEach, describe, expect, it } from 'vitest';
import { PageLoads } from './page-loads.ts';

let now: number;
let done: string[];
let waits: { run: () => void; ms: number; takenBack: boolean }[];
let loads: PageLoads;

beforeEach(() => {
  now = 0;
  done = [];
  waits = [];
  loads = new PageLoads({
    showStarting: () => done.push('starting'),
    loadPage: () => done.push('page'),
    now: () => now,
    wait: (run, ms) => {
      const wait = { run, ms, takenBack: false };
      waits.push(wait);
      return () => {
        wait.takenBack = true;
      };
    },
  });
});

const lostAgain = () => {
  loads.lost();
  waits.at(-1)?.run();
  return waits.at(-1)?.ms;
};

describe('the page of a window that lost it (#813)', () => {
  it('says that Scia is starting, then loads the page again', () => {
    loads.follow();
    loads.lost();
    expect(done).toEqual(['page', 'starting']);

    waits[0]!.run();

    expect(done).toEqual(['page', 'starting', 'page']);
  });

  it('waits longer each time, up to half a minute', () => {
    loads.follow();

    expect([1, 2, 3, 4, 5, 6, 7].map(lostAgain)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
    ]);
  });

  it('counts anew after a page that stood a minute', () => {
    loads.follow();
    lostAgain();
    lostAgain();
    now += 60_000;

    expect(lostAgain()).toBe(1_000);
  });

  it('does nothing more for the starting page lost too, nor twice for one loss', () => {
    loads.follow();
    loads.lost();
    loads.lost();

    expect(waits).toHaveLength(1);
    expect(done).toEqual(['page', 'starting']);
  });

  it('leaves the page to an engine that is not there yet', () => {
    loads.lost();

    expect(done).toEqual([]);
    expect(waits).toEqual([]);
  });

  it('loads the page at once for an engine that came back, and not again after it', () => {
    loads.follow();
    loads.lost();
    loads.follow();

    expect(done).toEqual(['page', 'starting', 'page']);
    expect(waits[0]!.takenBack).toBe(true);
  });

  it('loads nothing once the window is gone', () => {
    loads.follow();
    loads.lost();
    loads.stop();

    expect(waits[0]!.takenBack).toBe(true);
  });
});
