import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ClearCompleted } from './clear-completed.tsx';

describe('ClearCompleted (#215)', () => {
  it('has an icon and no ground, as no filter beside it, and takes the ground while it asks (#531)', async () => {
    render(<ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Clear completed' });
    const icon = button.querySelector('svg');

    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(button).not.toHaveClass('bg-tonal');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Clear 2 completed');
    expect(button).toHaveClass('bg-tonal');
    // The same one, so that the box is as wide as it was.
    expect(button.querySelector('svg')).toBe(icon);
  });

  it('is an icon with its name in a narrow window, and says its question there (#534)', async () => {
    render(<ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Clear completed' });
    const words = button.querySelector('svg + span');

    expect(button).toHaveAttribute('title', 'Clear completed');
    expect(words).toHaveClass('@max-[45rem]:sr-only');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Clear 2 completed');
    expect(button).not.toHaveAttribute('title');
    expect(words).not.toHaveClass('@max-[45rem]:sr-only');
  });

  it('moves no focus when it is drawn again with another way to hand it on', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={first} />,
    );
    const button = screen.getByRole('button', { name: 'Clear completed' });
    button.focus();

    rerender(<ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={second} />);

    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('hands the focus on, the last way it was given, when it leaves under it', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={first} />,
    );
    screen.getByRole('button', { name: 'Clear completed' }).focus();
    rerender(<ClearCompleted count={2} onClear={vi.fn()} onLeaveFocused={second} />);

    rerender(<></>);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
