const BUCKET_MS = 100;
// A transfer one tenth of a second old would read as ten times its speed.
const MIN_SPAN_MS = 1000;

interface Bucket {
  readonly at: number;
  bytes: number;
}

// The speed over the last few seconds. The caller passes the time: no clock in the domain.
export class SpeedMeter {
  readonly #windowMs: number;
  #buckets: Bucket[] = [];
  #firstAt: number | undefined;

  constructor(windowMs = 3000) {
    this.#windowMs = windowMs;
  }

  record(bytes: number, atMs: number): void {
    this.#firstAt ??= atMs;
    const at = atMs - (atMs % BUCKET_MS);
    const last = this.#buckets.at(-1);
    if (last?.at === at) {
      last.bytes += bytes;
    } else {
      this.#buckets.push({ at, bytes });
    }
    this.#forgetBefore(atMs - this.#windowMs);
  }

  get startedAt(): number | undefined {
    return this.#firstAt;
  }

  bytesPerSecond(nowMs: number): number {
    if (this.#firstAt === undefined) return 0;
    this.#forgetBefore(nowMs - this.#windowMs);
    const total = this.#buckets.reduce((sum, bucket) => sum + bucket.bytes, 0);
    const span = Math.min(this.#windowMs, Math.max(nowMs - this.#firstAt, MIN_SPAN_MS));
    return Math.round((total * 1000) / span);
  }

  #forgetBefore(limitMs: number): void {
    // A bucket stays while any of its tenth of a second is inside the window.
    const kept = this.#buckets.findIndex((bucket) => bucket.at + BUCKET_MS > limitMs);
    this.#buckets = kept === -1 ? [] : this.#buckets.slice(kept);
  }
}

// The window of the smoothed speed the time left rests on, and the transfer's first seconds that
// say nothing yet: a speed of a few bytes is not a time to show.
export const SMOOTHING_MS = 12_000;
export const WARM_UP_MS = 5000;
const STEP_S = 5;
const MINUTE_S = 60;

// Null while the speed says nothing. Under a minute, in steps of 5 s; from a minute on, in whole minutes.
export function leftSeconds(remaining: number, bytesPerSecond: number): number | null {
  if (bytesPerSecond <= 0) return null;
  if (remaining <= 0) return 0;
  const seconds = remaining / bytesPerSecond;
  if (seconds < MINUTE_S) return Math.max(STEP_S, Math.round(seconds / STEP_S) * STEP_S);
  return Math.round(seconds / MINUTE_S) * MINUTE_S;
}

export interface Estimate {
  readonly etaSeconds: number | null;
  readonly stalled: boolean;
}

// The time left of a transfer, from the speed its meter smooths over SMOOTHING_MS. Nothing is shown
// until WARM_UP_MS after its first byte; a whole window with no byte is "stalled", not a number.
export function estimateLeft(remaining: number, meter: SpeedMeter, nowMs: number): Estimate {
  const startedAt = meter.startedAt;
  if (startedAt === undefined || nowMs - startedAt < WARM_UP_MS)
    return { etaSeconds: null, stalled: false };
  const bytesPerSecond = meter.bytesPerSecond(nowMs);
  if (bytesPerSecond <= 0) return { etaSeconds: null, stalled: true };
  return { etaSeconds: leftSeconds(remaining, bytesPerSecond), stalled: false };
}
