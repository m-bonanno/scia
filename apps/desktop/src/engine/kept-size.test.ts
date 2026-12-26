import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepSizeWhenShown } from './kept-size.ts';

class Window extends EventEmitter {
  size = [840, 520];
  maximised = false;
  #telling = false;
  isDestroyed(): boolean {
    return false;
  }
  getSize(): number[] {
    return this.size;
  }
  // As Electron does: a size asked while it tells of another is lost.
  setSize(width: number, height: number): void {
    if (!this.#telling) this.resizeTo(width, height);
  }
  isMaximized(): boolean {
    return this.maximised;
  }
  resizeTo(width: number, height: number): void {
    this.size = [width, height];
    this.#telling = true;
    this.emit('resize');
    this.#telling = false;
  }
}

describe('keepSizeWhenShown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives back the size a window loses as it is shown, every time', () => {
    const window = new Window();
    for (let shown = 0; shown < 3; shown += 1) {
      keepSizeWhenShown(window);
      window.resizeTo(828, 498);
      vi.advanceTimersByTime(1);
      expect(window.size).toEqual([840, 520]);
    }
  });

  it('gives back the one side lost by a window already at its narrowest', () => {
    const window = new Window();
    window.size = [640, 720];
    keepSizeWhenShown(window);
    window.resizeTo(640, 698);
    vi.advanceTimersByTime(1);
    expect(window.size).toEqual([640, 720]);
  });

  it('leaves the size of the tile a window comes back into', () => {
    const window = new Window();
    for (const [width, height] of [
      [420, 520],
      [420, 260],
      [828, 900],
    ] as const) {
      window.size = [840, 520];
      keepSizeWhenShown(window);
      window.resizeTo(width, height);
      vi.advanceTimersByTime(1);
      expect(window.size).toEqual([width, height]);
    }
  });

  it('gives it back once: what the person does next stays', () => {
    const window = new Window();
    keepSizeWhenShown(window);
    window.resizeTo(828, 498);
    vi.advanceTimersByTime(1);
    window.resizeTo(830, 510);
    vi.advanceTimersByTime(1);
    expect(window.size).toEqual([830, 510]);
  });

  it('leaves a maximised window alone', () => {
    const window = new Window();
    window.maximised = true;
    keepSizeWhenShown(window);
    window.resizeTo(828, 498);
    vi.advanceTimersByTime(1);
    expect(window.size).toEqual([828, 498]);
  });

  it('leaves the size the person gives it later', () => {
    const window = new Window();
    keepSizeWhenShown(window);
    vi.advanceTimersByTime(1000);
    window.resizeTo(700, 440);
    vi.advanceTimersByTime(1);
    expect(window.size).toEqual([700, 440]);
    expect(window.listenerCount('resize')).toBe(0);
  });
});
