import { describe, expect, it } from 'vitest';
import { estimateLeft, leftSeconds, SMOOTHING_MS, SpeedMeter } from './speed.ts';

describe('SpeedMeter', () => {
  it('reads zero before anything arrived', () => {
    expect(new SpeedMeter().bytesPerSecond(5000)).toBe(0);
  });

  it('averages what arrived over the window', () => {
    const meter = new SpeedMeter(3000);
    for (let at = 0; at < 6000; at += 100) meter.record(1000, at);
    expect(meter.bytesPerSecond(6000)).toBe(10_000);
  });

  it('does not inflate the first instants of a transfer', () => {
    const meter = new SpeedMeter(3000);
    meter.record(50_000, 0);
    expect(meter.bytesPerSecond(100)).toBe(50_000);
  });

  it('falls to zero once the transfer has stalled for a whole window', () => {
    const meter = new SpeedMeter(3000);
    meter.record(90_000, 0);
    expect(meter.bytesPerSecond(2000)).toBe(45_000);
    expect(meter.bytesPerSecond(3100)).toBe(0);
  });
});

describe('leftSeconds', () => {
  it('rounds to 5 s steps under a minute, to nearest', () => {
    expect(leftSeconds(3000, 1000)).toBe(5);
    expect(leftSeconds(12_000, 1000)).toBe(10);
    expect(leftSeconds(58_000, 1000)).toBe(60);
  });

  it('rounds to whole minutes from a minute on', () => {
    expect(leftSeconds(61_000, 1000)).toBe(60);
    expect(leftSeconds(125_000, 1000)).toBe(120);
  });

  it('has no answer for a speed of zero', () => {
    expect(leftSeconds(1500, 0)).toBeNull();
  });

  it('says none is left for nothing remaining, not the 5 s floor', () => {
    expect(leftSeconds(0, 1000)).toBe(0);
  });
});

describe('estimateLeft', () => {
  it('shows nothing before a transfer has run for the warm-up', () => {
    const meter = new SpeedMeter(SMOOTHING_MS);
    for (let at = 0; at < 4900; at += 100) meter.record(1000, at);
    expect(estimateLeft(1_000_000, meter, 4900)).toEqual({ etaSeconds: null, stalled: false });
  });

  it('shows the estimate from the first update after the warm-up', () => {
    const meter = new SpeedMeter(SMOOTHING_MS);
    for (let at = 0; at < 5100; at += 100) meter.record(10_000, at);
    expect(estimateLeft(1_000_000, meter, 5100)).toEqual({ etaSeconds: 10, stalled: false });
  });

  it('says stalled when nothing arrived for a whole smoothing window', () => {
    const meter = new SpeedMeter(SMOOTHING_MS);
    for (let at = 0; at < 20_000; at += 100) meter.record(10_000, at);
    expect(estimateLeft(1_000_000, meter, 20_000 + SMOOTHING_MS)).toEqual({
      etaSeconds: null,
      stalled: true,
    });
  });

  it('shows no estimate and no stall before any byte', () => {
    expect(estimateLeft(1000, new SpeedMeter(SMOOTHING_MS), 9000)).toEqual({
      etaSeconds: null,
      stalled: false,
    });
  });

  it('holds steady while the speed wobbles between half and one and a half of its mean', () => {
    const steady = new SpeedMeter(SMOOTHING_MS);
    const wobbling = new SpeedMeter(SMOOTHING_MS);
    for (let second = 0; second < 30; second++) {
      for (let tick = 0; tick < 10; tick++) {
        const at = second * 1000 + tick * 100;
        steady.record(10_000, at);
        wobbling.record(second % 2 === 0 ? 5000 : 15_000, at);
      }
      const now = second * 1000 + 1000;
      if (now < 5000) continue;
      const mean = estimateLeft(1_000_000, steady, now).etaSeconds ?? 0;
      const wobble = estimateLeft(1_000_000, wobbling, now).etaSeconds ?? 0;
      expect(Math.abs(wobble - mean) / mean).toBeLessThanOrEqual(0.1);
    }
  });
});
