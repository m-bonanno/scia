import { describe, expect, it, vi } from 'vitest';
import { opensUnlessQuitting } from './window-opener.ts';

describe('opensUnlessQuitting', () => {
  it('opens the window while no quit has begun', () => {
    const open = vi.fn();

    opensUnlessQuitting(() => false, open)();

    expect(open).toHaveBeenCalledOnce();
  });

  it('opens nothing once a quit has begun', () => {
    const open = vi.fn();

    opensUnlessQuitting(() => true, open)();

    expect(open).not.toHaveBeenCalled();
  });

  it('reads the quit at each ask, as a menu open when the quit began is clicked after it', () => {
    let quitting = false;
    const open = vi.fn();
    const openWindow = opensUnlessQuitting(() => quitting, open);

    openWindow();
    quitting = true;
    openWindow();

    expect(open).toHaveBeenCalledOnce();
  });
});
