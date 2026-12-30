import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClearCompleted } from './clear-completed.tsx';

const words = { word: 'Clear completed', question: 'Clear 2 completed', about: 'all' };

describe('ClearCompleted (#215)', () => {
  it('has an icon and no ground, as no filter beside it, and takes the ground while it asks (#531)', async () => {
    render(<ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Clear completed' });
    const icon = button.querySelector('svg');

    expect(icon).toHaveAttribute('aria-hidden', 'true');
    expect(button).toHaveAttribute('data-variant', 'flat');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Clear 2 completed');
    // The ground of a button that asks.
    expect(button).toHaveAttribute('data-variant', 'secondary');
    // The same one, so that the box is as wide as it was.
    expect(button.querySelector('svg')).toBe(icon);
  });

  it('is an icon with its name in a narrow window, and says its question there (#534)', async () => {
    render(<ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Clear completed' });

    expect(button).toHaveAttribute('data-tip', 'Clear completed');
    expect(button).toHaveClass('folds');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Clear 2 completed');
    expect(button).not.toHaveAttribute('data-tip');
    expect(button).not.toHaveClass('folds');
  });

  it('says the words it is given, in its name, its tooltip and its question (#924)', async () => {
    render(
      <ClearCompleted
        word="Clear matching"
        question="Clear 1,200 completed"
        about="video"
        onClear={vi.fn()}
        onLeaveFocused={vi.fn()}
      />,
    );
    const button = screen.getByRole('button', { name: 'Clear matching' });
    expect(button).toHaveAttribute('data-tip', 'Clear matching');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Clear 1,200 completed');
  });

  it('takes its question back when what it is about changes (#924)', async () => {
    const onClear = vi.fn();
    const about = (subject: string) => (
      <ClearCompleted {...words} about={subject} onClear={onClear} onLeaveFocused={vi.fn()} />
    );
    const { rerender } = render(about('video'));
    const button = screen.getByRole('button', { name: 'Clear completed' });
    await userEvent.click(button);

    rerender(about('image'));

    expect(button).toHaveAccessibleName('Clear completed');
    await userEvent.click(button);
    expect(onClear).not.toHaveBeenCalled();
  });

  // jsdom lays nothing out: the boxes are the spec's, and the built app holds the real ones.
  describe('beside the end of the filters’ line (#924)', () => {
    const LINE_END = 600;
    let questionWidth = 0;
    let measure: () => void = () => undefined;

    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(told: () => void) {
            measure = told;
          }
          observe = vi.fn();
          disconnect = vi.fn();
        },
      );
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element,
      ) {
        const margin =
          this instanceof HTMLElement ? Number.parseFloat(this.style.marginInlineStart || '0') : 0;
        return this.classList.contains('asks-over')
          ? new DOMRect(400 + margin, 0, questionWidth, 32)
          : new DOMRect(0, 0, LINE_END, 32);
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('moves its question back by what goes past the end, once, and only while it does', () => {
      render(
        <div className="filters-line">
          <ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={vi.fn()} />
        </div>,
      );
      const box = screen
        .getByRole('button', { name: 'Clear completed' })
        .closest<HTMLElement>('.asks-over');

      questionWidth = 243;
      measure();
      expect(box?.style.marginInlineStart).toBe('-43px');
      measure();
      expect(box?.style.marginInlineStart).toBe('-43px');

      questionWidth = 32;
      measure();
      expect(box?.style.marginInlineStart).toBe('');
    });

    it('keeps the room it had at rest while it asks, and no longer', async () => {
      const line = (word: string) => (
        <div className="filters-line">
          <ClearCompleted {...words} word={word} onClear={vi.fn()} onLeaveFocused={vi.fn()} />
        </div>
      );
      const { rerender } = render(line('Clear Reddit'));
      const button = screen.getByRole('button', { name: 'Clear Reddit' });
      const kept = () =>
        button.closest<HTMLElement>('.clear-completed')?.style.getPropertyValue('--at-rest');

      questionWidth = 114;
      measure();
      expect(kept()).toBe('');

      await userEvent.click(button);
      questionWidth = 232;
      measure();
      expect(kept()).toBe('114px');

      await userEvent.keyboard('{Escape}');
      questionWidth = 114;
      measure();
      expect(kept()).toBe('');

      rerender(line('Clear Instagram'));
      questionWidth = 137;
      measure();
      await userEvent.click(button);
      questionWidth = 255;
      measure();
      expect(kept()).toBe('137px');
    });
  });

  it('moves no focus when it is drawn again with another way to hand it on', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={first} />,
    );
    const button = screen.getByRole('button', { name: 'Clear completed' });
    button.focus();

    rerender(<ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={second} />);

    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    expect(button).toHaveFocus();
  });

  it('hands the focus on, the last way it was given, when it leaves under it', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(
      <ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={first} />,
    );
    screen.getByRole('button', { name: 'Clear completed' }).focus();
    rerender(<ClearCompleted {...words} onClear={vi.fn()} onLeaveFocused={second} />);

    rerender(<></>);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });
});
