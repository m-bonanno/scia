import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AllCommand } from './all-command.ts';
import { PauseAll } from './pause-all.tsx';

describe('PauseAll (#648)', () => {
  const drawn = (command: AllCommand, onPress = vi.fn(async () => undefined)) => ({
    onPress,
    ...render(<PauseAll command={command} onPress={onPress} />),
  });

  it('has an icon and no ground, as no filter beside it, and is its icon alone in a narrow window', () => {
    drawn(AllCommand.Pause);
    const button = screen.getByRole('button', { name: 'Pause all' });

    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(button).toHaveAttribute('data-variant', 'flat');
    expect(button).toHaveAttribute('data-tip', 'Pause all');
    expect(button).toHaveClass('folds');
  });

  it('keeps the focus and its width as one word takes the place of the other', () => {
    const { rerender, onPress } = drawn(AllCommand.Pause);
    const button = screen.getByRole('button', { name: 'Pause all' });
    button.focus();
    // Both words stand in the button, the one not said hidden: it is as wide as the longer.
    expect(button).toHaveTextContent('Pause allResume all');

    rerender(<PauseAll command={AllCommand.Resume} onPress={onPress} />);

    expect(screen.getByRole('button', { name: 'Resume all' })).toBe(button);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('data-tip', 'Resume all');
    expect(button).toHaveTextContent('Pause allResume all');
  });

  it('is one press at a double click, though the word changed under it, and with Enter held', async () => {
    const { rerender, onPress } = drawn(AllCommand.Pause);
    const button = screen.getByRole('button', { name: 'Pause all' });

    fireEvent.click(button, { detail: 1 });
    await vi.waitFor(() => {
      expect(button).not.toHaveAttribute('aria-disabled', 'true');
    });
    rerender(<PauseAll command={AllCommand.Resume} onPress={onPress} />);
    fireEvent.click(button, { detail: 2 });

    expect(onPress).toHaveBeenCalledOnce();
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false);
  });

  it('asks once while the answer is waited for, and shows a long wait', async () => {
    let settle: () => void = () => undefined;
    const { onPress } = drawn(
      AllCommand.Pause,
      vi.fn(
        () =>
          new Promise<undefined>((resolve) => {
            settle = () => {
              resolve(undefined);
            };
          }),
      ),
    );
    const button = screen.getByRole('button', { name: 'Pause all' });

    await userEvent.click(button);
    await vi.waitFor(() => {
      expect(button).toHaveAttribute('aria-busy', 'true');
    });
    await userEvent.click(button);
    expect(onPress).toHaveBeenCalledOnce();

    settle();
    await vi.waitFor(() => {
      expect(button).not.toHaveAttribute('aria-busy');
    });
  });
});
