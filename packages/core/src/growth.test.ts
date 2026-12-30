import { describe, expect, it } from 'vitest';
import { Growth, GROWTH_RULE, type StepMeasure } from './growth.ts';

const MIB = 1024 * 1024;

const measure = (connections: number, speed: number, rest: Partial<StepMeasure> = {}) => ({
  connections,
  bytesPerSecond: speed,
  remainingBytes: 1000 * MIB,
  heldShare: 0,
  ...rest,
});

// The connections a download goes through when each brings as much as the first.
function steps(most: number): number[] {
  const growth = new Growth(most);
  const taken = [1];
  while (!growth.isOver) {
    const connections = taken.at(-1)!;
    const next = growth.next(measure(connections, connections * MIB));
    if (next !== connections) taken.push(next);
  }
  return taken;
}

describe('Growth', () => {
  it('doubles the connections, up to the most, while each step helps', () => {
    expect(steps(8)).toEqual([1, 2, 4, 8]);
    expect(steps(12)).toEqual([1, 2, 4, 8, 12]);
    expect(steps(2)).toEqual([1, 2]);
  });

  it('is over from the start when one connection is the most', () => {
    expect(new Growth(1).isOver).toBe(true);
    expect(new Growth(0).isOver).toBe(true);
    expect(new Growth(1).next(measure(1, MIB))).toBe(1);
    expect(new Growth(2).isOver).toBe(false);
  });

  it('stops for good at a step that brings less than a quarter more', () => {
    const growth = new Growth(8);
    expect(growth.next(measure(1, 1000))).toBe(2);
    expect(growth.next(measure(2, 1249))).toBe(2);
    expect(growth.isOver).toBe(true);
    expect(growth.next(measure(2, 100_000))).toBe(2);
  });

  it('goes on at a step that brings exactly a quarter more', () => {
    const growth = new Growth(8);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 1250))).toBe(4);
    expect(growth.isOver).toBe(false);
  });

  it('is over once the most is reached, whatever the last step brought', () => {
    const growth = new Growth(2);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 100_000))).toBe(2);
    expect(growth.isOver).toBe(true);
  });

  it('adds none with less than five seconds left, and looks again at the next measure', () => {
    const growth = new Growth(8);
    expect(growth.next(measure(1, 1000, { remainingBytes: 4999 }))).toBe(1);
    expect(growth.isOver).toBe(false);
    expect(growth.next(measure(1, 1000, { remainingBytes: 5000 }))).toBe(2);
  });

  it('remembers no speed of a measure that had too little left', () => {
    const growth = new Growth(8);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 2000, { remainingBytes: 9999 }))).toBe(2);
    // Slower than both speeds before it, and judged against neither.
    expect(growth.next(measure(2, 900))).toBe(4);
  });

  it('judges nothing while a speed limit holds the connections', () => {
    const growth = new Growth(8);
    expect(growth.next(measure(1, 1000))).toBe(2);
    expect(growth.next(measure(2, 1000, { heldShare: 0.8 }))).toBe(2);
    expect(growth.isOver).toBe(false);
    expect(growth.next(measure(2, 2000))).toBe(4);
  });

  // A limit set or lifted half way through a measure slows it without holding all of it.
  it('ends nothing by a measure whose missing gain the limit explains', () => {
    const growth = new Growth(8);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 1000, { heldShare: 0.2 }))).toBe(2);
    expect(growth.isOver).toBe(false);
    expect(growth.next(measure(2, 2000))).toBe(4);
  });

  it('is over at a step that would have brought too little without the limit too', () => {
    const growth = new Growth(8);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 1000, { heldShare: 0.19 }))).toBe(2);
    expect(growth.isOver).toBe(true);
  });

  it('judges nothing by a measure with no byte', () => {
    const growth = new Growth(8);
    expect(growth.next(measure(1, 0))).toBe(1);
    expect(growth.isOver).toBe(false);
    growth.next(measure(1, 1000));
    expect(growth.next(measure(2, 0))).toBe(2);
    expect(growth.isOver).toBe(false);
    expect(growth.next(measure(2, 1249))).toBe(2);
    expect(growth.isOver).toBe(true);
  });

  it('adds none once it is stopped', () => {
    const growth = new Growth(8);
    growth.stop();
    expect(growth.isOver).toBe(true);
    expect(growth.next(measure(1, 1000))).toBe(1);
  });

  it('takes every step at once under a rule that asks for no gain', () => {
    const growth = new Growth(8, { settleMs: 0, measureMs: 0, gain: 0, secondsLeft: 0 });
    expect(growth.next(measure(1, 0, { heldShare: 1, remainingBytes: 0 }))).toBe(2);
    expect(growth.next(measure(2, 0, { heldShare: 1, remainingBytes: 0 }))).toBe(4);
  });

  it('measures for a second, half a second after a step', () => {
    expect(GROWTH_RULE).toEqual({ settleMs: 500, measureMs: 1000, gain: 1.25, secondsLeft: 5 });
  });
});
