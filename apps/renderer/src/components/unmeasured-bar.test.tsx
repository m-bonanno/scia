import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UnmeasuredBar } from './unmeasured-bar.tsx';

const drawn = (moves = true) => {
  cleanup();
  render(<UnmeasuredBar label="Progress" moves={moves} />);
  return screen.getByRole('progressbar', { name: 'Progress' });
};

describe('UnmeasuredBar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('moves while something runs, and is an empty track otherwise, with no measure in either', () => {
    const running = drawn();
    expect(running).toHaveAttribute('data-indeterminate');
    expect(running).not.toHaveAttribute('aria-valuenow');

    const still = drawn(false);
    expect(still).not.toHaveAttribute('data-indeterminate');
    expect(still).not.toHaveAttribute('aria-valuenow');
  });

  it('is an empty track where less motion is asked: a part standing still reads as a share done (#537)', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      Object.assign(new EventTarget() as MediaQueryList, {
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
      }),
    );

    expect(drawn()).not.toHaveAttribute('data-indeterminate');
  });
});
