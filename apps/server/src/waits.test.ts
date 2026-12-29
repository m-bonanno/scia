import { WaitCause } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { asksForAnother, defaultWaitMs, Waits } from './waits.ts';

describe('defaultWaitMs', () => {
  it('waits longer each time in a row, and never past a minute', () => {
    expect([1, 2, 3, 4, 5, 6, 500].map(defaultWaitMs)).toEqual([
      5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000,
    ]);
  });
});

describe('asksForAnother', () => {
  it('is ever rarer, a handful of times in a night', () => {
    const rounds = Array.from({ length: 480 }, (_, index) => index + 1);
    expect(rounds.filter(asksForAnother)).toEqual([3, 6, 12, 24, 48, 96, 192, 384]);
  });
});

describe('Waits', () => {
  const waits = () => new Waits((round) => round * 100);

  it('is over once its time has passed, and says until then whom it is for', () => {
    const all = waits();
    all.begin('a', WaitCause.Host, 900, 1000);

    expect(all.isOver('a', 1099)).toBe(false);
    expect(all.nextInMs(1040)).toBe(60);
    expect(all.isOver('a', 1100)).toBe(true);
    expect(all.nextInMs(1100)).toBeUndefined();
    // Still waited for: it is being asked.
    expect(all.causeOf('a')).toBe(WaitCause.Host);
    expect(all.isOver('nobody', 0)).toBe(true);
    expect(all.causeOf('nobody')).toBeUndefined();
  });

  it('counts the times in a row until it answers', () => {
    const all = waits();
    all.begin('a', WaitCause.Host, 0, 0);
    all.begin('a', WaitCause.Host, 100, 100);
    expect(all.isOver('a', 299)).toBe(false);
    expect(all.isOver('a', 300)).toBe(true);

    expect(all.end('a')).toBe(true);
    expect(all.end('a')).toBe(false);
    all.begin('a', WaitCause.Host, 300, 300);
    expect(all.isOver('a', 400)).toBe(true);
  });

  it('is one time for all those an outage cuts together', () => {
    const all = waits();
    all.begin('a', WaitCause.Host, 0, 50);
    all.begin('a', WaitCause.Host, 10, 60);
    all.begin('a', WaitCause.Host, 40, 70);

    expect(all.isOver('a', 150)).toBe(true);
  });

  it('is cut short when the person asks, and counts on', () => {
    const all = waits();
    all.begin('a', WaitCause.Service, 1000, 1000);
    all.cutShort('a');
    all.cutShort('nobody');

    expect(all.isOver('a', 1001)).toBe(true);
    expect(all.causeOf('nobody')).toBeUndefined();
    all.begin('a', WaitCause.Service, 1001, 1001);
    expect(all.isOver('a', 1200)).toBe(false);
  });

  it('says the soonest of several, and forgets whom nobody waits for', () => {
    const all = waits();
    all.begin('a', WaitCause.Host, 0, 0);
    all.begin('b', WaitCause.Host, 50, 50);
    expect(all.nextInMs(0)).toBe(100);

    all.keepOnly(new Set(['b']));
    expect(all.causeOf('a')).toBeUndefined();
    expect(all.nextInMs(0)).toBe(150);
  });
});
