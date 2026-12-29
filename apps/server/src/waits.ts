import type { WaitCause } from '@scia/core';

// The first wait after the attempts of a run, then twice as long each time, to a minute.
const FIRST_MS = 5000;
const LONGEST_MS = 60_000;

export function defaultWaitMs(round: number): number {
  return Math.min(LONGEST_MS, FIRST_MS * 2 ** (round - 1));
}

// The times in a row after which the address a service or a page gave is asked for anew, for its
// server may be gone for good: the 3rd, 6th, 12th, 24th…, a handful in a night, since each may count
// against what an account is allowed.
export function asksForAnother(times: number): boolean {
  const thirds = times / 3;
  return Number.isInteger(thirds) && (thirds & (thirds - 1)) === 0;
}

interface Wait {
  readonly cause: WaitCause;
  // How many times in a row it did not answer.
  readonly round: number;
  readonly began: number;
  // When it may be asked again.
  readonly until: number;
}

// Whom the queue waits for: a host or a service that does not answer (#724, #726). One wait for all
// the downloads of a host: they are not each tried in turn against a line that is down. Times are the
// caller's, of a clock that does not step.
export class Waits {
  readonly #waits = new Map<string, Wait>();
  readonly #waitMs: (round: number) => number;

  constructor(waitMs: (round: number) => number = defaultWaitMs) {
    this.#waitMs = waitMs;
  }

  // It did not answer who asked it at `askedAt`. Those that were asking when the wait began are cut by
  // the same outage: they make it no longer.
  begin(whom: string, cause: WaitCause, askedAt: number, now: number): void {
    const wait = this.#waits.get(whom);
    if (wait !== undefined && askedAt < wait.began) return;
    const round = (wait?.round ?? 0) + 1;
    this.#waits.set(whom, { cause, round, began: now, until: now + this.#waitMs(round) });
  }

  // It answered: whether it was waited for.
  end(whom: string): boolean {
    return this.#waits.delete(whom);
  }

  // The person asked: it is tried now, and a wait after it is no shorter than it would be.
  cutShort(whom: string): void {
    const wait = this.#waits.get(whom);
    if (wait !== undefined) this.#waits.set(whom, { ...wait, until: 0 });
  }

  causeOf(whom: string): WaitCause | undefined {
    return this.#waits.get(whom)?.cause;
  }

  isOver(whom: string, now: number): boolean {
    return (this.#waits.get(whom)?.until ?? 0) <= now;
  }

  // Forgets whom nobody waits for any more.
  keepOnly(whom: ReadonlySet<string>): void {
    for (const each of this.#waits.keys()) if (!whom.has(each)) this.#waits.delete(each);
  }

  // How long until the next one may be asked again.
  nextInMs(now: number): number | undefined {
    const left = [...this.#waits.values()].map(({ until }) => until - now).filter((ms) => ms > 0);
    return left.length === 0 ? undefined : Math.min(...left);
  }
}
