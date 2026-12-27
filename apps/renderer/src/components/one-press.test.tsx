import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from '@viraui/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useOnePress } from './one-press.ts';

function Pressable({ onPress }: { readonly onPress: () => void }): ReactNode {
  const press = useOnePress();
  return (
    <button
      type="button"
      onKeyDown={press.onKeyDown}
      onClick={(event) => {
        if (!press.sawTheOneBefore(event)) onPress();
      }}
    >
      Press
    </button>
  );
}

describe('useOnePress', () => {
  it('takes the later clicks of a burst it saw begin as the same press', () => {
    const onPress = vi.fn();
    render(<Pressable onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Press' });

    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 2 });
    fireEvent.click(button, { detail: 3 });

    expect(onPress).toHaveBeenCalledOnce();
  });

  it('takes a click that says it is a later one, of a burst it did not see whole, as a press of its own', () => {
    const onPress = vi.fn();
    render(<Pressable onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Press' });

    // The click before this one landed on another button, which slid away under the pointer.
    fireEvent.click(button, { detail: 1 });
    fireEvent.click(button, { detail: 3 });

    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('counts the clicks it did nothing for, when it is given them on their way in', () => {
    const onPress = vi.fn();
    // ViraUI's button calls no `onClick` while it is loading.
    function Loading({ loading }: { readonly loading: boolean }): ReactNode {
      const press = useOnePress();
      return (
        <Button
          loading={loading}
          onClickCapture={press.sawTheOneBefore}
          onClick={(event) => {
            if (!press.sawTheOneBefore(event)) onPress();
          }}
        >
          Press
        </Button>
      );
    }
    const { rerender } = render(<Loading loading={false} />);
    const button = screen.getByRole('button', { name: 'Press' });

    fireEvent.click(button, { detail: 1 });
    rerender(<Loading loading />);
    fireEvent.click(button, { detail: 2 });
    rerender(<Loading loading={false} />);
    fireEvent.click(button, { detail: 3 });
    expect(onPress).toHaveBeenCalledOnce();

    fireEvent.click(button, { detail: 1 });
    expect(onPress).toHaveBeenCalledTimes(2);
  });
});
