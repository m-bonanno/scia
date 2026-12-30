export interface GrowthRule {
  // After the last connection of a step has its first byte, before its speed is measured.
  readonly settleMs: number;
  readonly measureMs: number;
  // How many times faster a step must make the download to have helped.
  readonly gain: number;
  // No connection is added with less of the download left than this, at its present speed.
  readonly secondsLeft: number;
}

export const GROWTH_RULE: GrowthRule = {
  settleMs: 500,
  measureMs: 1000,
  gain: 1.25,
  secondsLeft: 5,
};

export interface StepMeasure {
  readonly connections: number;
  readonly bytesPerSecond: number;
  readonly remainingBytes: number;
  // The part of the connections' time, from 0 to 1, spent waiting on a speed limit.
  readonly heldShare: number;
}

// How many connections a download should have: one, then twice as many for as long as each step
// makes it faster (#870).
export class Growth {
  readonly #most: number;
  readonly #rule: GrowthRule;
  #before: number | undefined;
  #isOver: boolean;

  constructor(most: number, rule: GrowthRule = GROWTH_RULE) {
    this.#most = most;
    this.#rule = rule;
    this.#isOver = most <= 1;
  }

  get isOver(): boolean {
    return this.#isOver;
  }

  stop(): void {
    this.#isOver = true;
  }

  next({ connections, bytesPerSecond, remainingBytes, heldShare }: StepMeasure): number {
    const { gain, secondsLeft } = this.#rule;
    if (this.#isOver) return connections;
    // Lifting the limit would bring more than a step must: the limit sets the speed, not the host.
    if (heldShare * gain >= 1) return connections;
    // A second with no byte says nothing of the connections, and a silent host is not given more.
    if (bytesPerSecond === 0 && gain > 0) return connections;
    const wanted = (this.#before ?? 0) * gain;
    if (connections >= this.#most || bytesPerSecond < wanted * (1 - heldShare)) {
      this.stop();
      return connections;
    }
    // A limit set or lifted during the measure is what the step lacks: the next measure judges it.
    if (bytesPerSecond < wanted) return connections;
    if (remainingBytes < bytesPerSecond * secondsLeft) {
      this.#before = undefined;
      return connections;
    }
    this.#before = bytesPerSecond;
    return Math.min(this.#most, connections * 2);
  }
}
