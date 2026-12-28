import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Throttle, underBoth } from './throttle.ts';

// What a connection books before a read. At this many bytes a second, a booking is a second.
const BOOKED = 64 * 1024;

describe('Throttle', () => {
  let clockMs: number;
  const now = () => clockMs;
  const pass = async (ms: number) => {
    clockMs += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  // Whether a wait is over, without waiting for it.
  const watch = (wait: Promise<void>) => {
    const state = { over: false, failure: undefined as unknown };
    wait.then(
      () => (state.over = true),
      (error: unknown) => (state.failure = error),
    );
    return state;
  };
  const never = new AbortController().signal;

  beforeEach(() => {
    clockMs = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds nobody while there is no limit', async () => {
    const allowance = new Throttle(null, now).allowance();

    const holds = [allowance.next(), allowance.next()];
    allowance.took(50_000_000);
    holds.push(allowance.next());

    expect(holds.map((hold) => hold.ms)).toEqual([0, 0, 0]);
    await holds[2]!.over(never);
  });

  it('makes room before a read, for one connection after the other', () => {
    const throttle = new Throttle(BOOKED, now);

    const holds = [1, 2, 3].map(() => throttle.allowance().next().ms);

    expect(holds).toEqual([0, 1000, 2000]);
  });

  it('books before every read what the last one took: a read is made only against room for a whole one', () => {
    const throttle = new Throttle(BOOKED, now);
    const reading = throttle.allowance();
    reading.next();

    // A first read is short of a whole one — by the answer's headers, in a real one; by an
    // eighth here: what is left of the booking is not room for the next.
    reading.took((BOOKED * 7) / 8);
    expect(reading.next().ms).toBe(1000);
    reading.took(BOOKED);
    expect(reading.next().ms).toBe(1875);

    // Two reads were taken and a third is booked: three seconds' worth, less the eighth.
    expect(throttle.allowance().next().ms).toBe(2875);
  });

  it('books nothing more while what is booked is a whole read', () => {
    const throttle = new Throttle(BOOKED, now);
    const idle = throttle.allowance();
    idle.next();

    expect(idle.next().ms).toBe(0);
    expect(throttle.allowance().next().ms).toBe(1000);
  });

  it('does not let the line fall behind for a timer that fires late', async () => {
    // Ten milliseconds a read.
    const throttle = new Throttle(BOOKED * 100, now);
    const reading = throttle.allowance();
    reading.next();
    reading.took(BOOKED);
    const wait = watch(reading.next().over(never));

    // The ten milliseconds asked for take forty, as they do on a system whose timer ticks.
    clockMs += 30;
    await pass(10);
    expect(wait.over).toBe(true);

    // The reads that the late wake held up follow at once; then the limit holds again.
    const holds = [1, 2, 3, 4].map(() => {
      reading.took(BOOKED);
      return reading.next().ms;
    });
    expect(holds).toEqual([0, 0, 0, 10]);
  });

  it('waits once for as many reads as a booking covers, where a read is smaller than a whole one', () => {
    const throttle = new Throttle(BOOKED, now);
    const overTls = throttle.allowance();
    overTls.next();

    // A quarter of a whole read each time, as a record of an encrypted connection is.
    const holds = [1, 2, 3, 4].map(() => {
      overTls.took(BOOKED / 4);
      return overTls.next().ms;
    });

    // Nothing more is booked while what is booked covers a read of the size it has made.
    expect(holds).toEqual([0, 0, 0, 1000]);
    expect(throttle.allowance().next().ms).toBe(2000);
  });

  it('keeps room for the largest read the connection has made, not for the last', () => {
    const throttle = new Throttle(BOOKED, now);
    const uneven = throttle.allowance();
    uneven.next();
    uneven.took(BOOKED);
    expect(uneven.next().ms).toBe(1000);

    // A short read after a whole one: three quarters are still booked, and a whole read may
    // come next. The quarter that is missing is booked now, not after it was passed.
    uneven.took(BOOKED / 4);
    expect(uneven.next().ms).toBe(2000);
  });

  it('has a read larger than any the connection made before paid for before the next', () => {
    const throttle = new Throttle(BOOKED, now);
    const growing = throttle.allowance();
    growing.next();
    growing.took(BOOKED / 4);
    growing.took(BOOKED / 4);
    growing.took(BOOKED / 4);

    // A quarter is booked, and the read brings a whole one: three quarters beyond the booking.
    growing.took(BOOKED);
    expect(growing.next().ms).toBe(1000);

    // The three quarters and the next whole read: a second and three quarters after the first.
    expect(throttle.allowance().next().ms).toBe(2750);
  });

  it('never leaves a whole read unpaid, however the reads of a connection grow', () => {
    const throttle = new Throttle(BOOKED, now);
    const growing = throttle.allowance();
    growing.next();
    // Seven reads of an eighth: the eighth still booked covers another like them.
    const small = [1, 2, 3, 4, 5, 6, 7].map(() => {
      growing.took(BOOKED / 8);
      return growing.next().ms;
    });
    expect(small).toEqual([0, 0, 0, 0, 0, 0, 0]);

    // Then a whole one: seven eighths beyond what was booked, the most a read can pass it by.
    growing.took(BOOKED);
    expect(growing.next().ms).toBe(1000);
    growing.settle();

    // Everything it read is booked: fifteen eighths, a second and seven eighths.
    expect(throttle.allowance().next().ms).toBe(1875);
  });

  it('books no more than its range can still bring', () => {
    const throttle = new Throttle(BOOKED, now);
    const small = throttle.allowance(BOOKED / 4);
    small.next();

    expect(throttle.allowance().next().ms).toBe(250);
    small.took(BOOKED / 4);
    expect(small.next().ms).toBe(0);
    small.settle();
    expect(throttle.allowance().next().ms).toBe(1250);
  });

  it('lets a read that is under way when a limit is set finish, and has it paid for before the next', () => {
    const throttle = new Throttle(null, now);
    const [first, second] = [throttle.allowance(), throttle.allowance()];
    first.next();
    second.next();

    throttle.limit(BOOKED);
    // Both were in the middle of a read: it cannot be taken back, one read each passes.
    first.took(BOOKED);
    second.took(BOOKED);

    // Each books the read it made and the one it asks for: two seconds' worth each.
    expect(first.next().ms).toBe(0);
    expect(second.next().ms).toBe(2000);
    expect(throttle.allowance().next().ms).toBe(4000);
  });

  it('forgets, when the limit changes, what a connection had booked under the old one', () => {
    const throttle = new Throttle(BOOKED, now);
    const reading = throttle.allowance();
    reading.next();

    throttle.limit(BOOKED);

    // It books its read again: the limit that took the first booking is gone.
    expect(reading.next().ms).toBe(0);
    expect(throttle.allowance().next().ms).toBe(1000);
  });

  it('gives back what a connection booked and did not read', () => {
    const throttle = new Throttle(BOOKED, now);
    const small = throttle.allowance();
    small.next();

    small.took(BOOKED / 4);
    small.settle();

    expect(throttle.allowance().next().ms).toBe(250);
  });

  it('counts what a read brought beyond the booking', () => {
    const throttle = new Throttle(BOOKED, now);
    const generous = throttle.allowance();
    generous.next();

    generous.took(2 * BOOKED);
    generous.settle();

    expect(throttle.allowance().next().ms).toBe(2000);
  });

  it('lets a connection read when its turn comes, not before', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();
    const wait = watch(throttle.allowance().next().over(never));

    await pass(999);
    expect(wait.over).toBe(false);
    await pass(1);
    expect(wait.over).toBe(true);
  });

  it('ends a wait with its signal, gives its booking back, and leaves the others waiting', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();
    const stopped = new AbortController();
    const paused = throttle.allowance();
    const pausedWait = watch(paused.next().over(stopped.signal));
    const otherWait = watch(throttle.allowance().next().over(never));

    stopped.abort(new Error('paused'));
    await pass(0);
    paused.settle();

    expect(pausedWait.failure).toEqual(new Error('paused'));
    expect(otherWait.over).toBe(false);
    // Three were booked and one was given back: the next waits two seconds, not three.
    expect(throttle.allowance().next().ms).toBe(2000);
    await pass(2000);
    expect(otherWait.over).toBe(true);
  });

  it('does not start a wait for a signal that has already ended', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();

    await expect(
      throttle
        .allowance()
        .next()
        .over(AbortSignal.abort(new Error('paused'))),
    ).rejects.toThrow('paused');
  });

  it('frees at once who waits when the limit is lifted', async () => {
    const throttle = new Throttle(BOOKED, now);
    const waits = [1, 2, 3, 4].map(() => watch(throttle.allowance().next().over(never)));
    await pass(0);
    expect(waits.map((wait) => wait.over)).toEqual([true, false, false, false]);

    throttle.limit(null);
    await pass(0);

    expect(waits.map((wait) => wait.over)).toEqual([true, true, true, true]);
  });

  it('has who waits wait again under the new limit when it changes', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();
    const first = watch(throttle.allowance().next().over(never));
    const second = watch(throttle.allowance().next().over(never));

    throttle.limit(2 * BOOKED);
    await pass(0);
    // The first to ask again finds the line free; the second waits for the first one's read.
    expect([first.over, second.over]).toEqual([true, false]);
    await pass(500);
    expect(second.over).toBe(true);
  });

  it('does not wait under a limit that changed between the asking and the wait', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();
    const hold = throttle.allowance().next();

    throttle.limit(null);
    const wait = watch(hold.over(never));
    await pass(0);

    expect(wait.over).toBe(true);
  });

  it('gives nothing back to a limit that has forgotten the booking', () => {
    const throttle = new Throttle(BOOKED, now);
    const before = throttle.allowance();
    before.next();

    throttle.limit(BOOKED);
    throttle.allowance().next();
    before.settle();

    // The one booking made since the change stands whole.
    expect(throttle.allowance().next().ms).toBe(1000);
  });

  it('gives back a booking it made again under the new limit', async () => {
    const throttle = new Throttle(BOOKED, now);
    throttle.allowance().next();
    const waiting = throttle.allowance();
    const wait = watch(waiting.next().over(never));

    throttle.limit(BOOKED);
    await pass(0);
    expect(wait.over).toBe(true);
    throttle.allowance().next();
    waiting.settle();

    expect(throttle.allowance().next().ms).toBe(1000);
  });

  it('holds a connection for the longer of two limits, and gives both back what it did not read (#42)', async () => {
    const own = new Throttle(BOOKED, now);
    const all = new Throttle(2 * BOOKED, now);
    const held = underBoth(own.allowance(), all.allowance());
    held.next();
    held.took(BOOKED);

    const hold = held.next();
    expect(hold.ms).toBe(1000);
    const wait = watch(hold.over(never));
    await pass(999);
    expect(wait.over).toBe(false);
    await pass(1);
    expect(wait.over).toBe(true);
    // The limit for all is not the download's own: another reads meanwhile.
    expect(all.allowance().next().ms).toBeLessThan(own.allowance().next().ms);

    const [ownBack, allBack] = [new Throttle(BOOKED, now), new Throttle(BOOKED, now)];
    const paused = underBoth(ownBack.allowance(), allBack.allowance());
    paused.next();
    paused.settle();
    expect([ownBack.allowance().next().ms, allBack.allowance().next().ms]).toEqual([0, 0]);
  });
});
