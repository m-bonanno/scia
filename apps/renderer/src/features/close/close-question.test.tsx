import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SciaBridge } from '@/lib/bridge.ts';
import { CloseQuestion } from './close-question.tsx';

describe('CloseQuestion (#740)', () => {
  afterEach(() => {
    delete window.scia;
  });

  function aShell(question: unknown = { tray: true }) {
    let asked: () => void = () => undefined;
    const closeWindow = vi.fn(async () => undefined);
    window.scia = {
      onCloseAsked: (listener: () => void) => {
        asked = listener;
        return () => undefined;
      },
      takeCloseQuestion: async () => question,
      closeWindow,
    } as unknown as SciaBridge;
    const onError = vi.fn();
    const tell = vi.fn();
    render(<CloseQuestion onError={onError} tell={tell} />);
    const press = async () => {
      await act(async () => {
        asked();
      });
    };
    return { closeWindow, onError, tell, press };
  }
  const question = () => screen.findByRole('dialog', { name: 'Close Scia?' });
  const gone = () =>
    waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

  it.each([
    ['Minimize', 'minimize'],
    ['Keep in the tray', 'tray'],
    ['Quit Scia', 'quit'],
  ])('closes as "%s" says, this once', async (name, choice) => {
    const { closeWindow, press } = aShell();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await press();

    await userEvent.click(within(await question()).getByRole('button', { name }));

    expect(closeWindow).toHaveBeenCalledExactlyOnceWith(choice, false);
    await gone();
  });

  it('has the choice remembered when asked to, and forgets the tick by the next time', async () => {
    const { closeWindow, press } = aShell();
    const box = () =>
      screen.getByRole('checkbox', { name: 'Remember my choice and don’t ask again' });
    await press();
    await question();
    await userEvent.click(box());
    // An X pressed again leaves the question as it is.
    await press();
    expect(box()).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Minimize' }));
    expect(closeWindow).toHaveBeenCalledExactlyOnceWith('minimize', true);
    await gone();

    await press();
    await question();

    expect(box()).not.toBeChecked();
  });

  it('closes nothing when it is dismissed', async () => {
    const { closeWindow, press } = aShell();
    await press();
    await question();

    await userEvent.keyboard('{Escape}');

    await gone();
    expect(closeWindow).not.toHaveBeenCalled();
  });

  it('offers no tray where none is shown', async () => {
    const { press } = aShell({ tray: false });
    await press();
    const sheet = await question();

    expect(within(sheet).queryByRole('button', { name: 'Keep in the tray' })).toBeNull();
    expect(sheet).not.toHaveTextContent('tray');
  });

  it('is not shown for a close main has decided already', async () => {
    const { press } = aShell(null);
    await press();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says that the choice was not remembered', async () => {
    const { closeWindow, onError, tell, press } = aShell();
    closeWindow.mockRejectedValue(new Error('not kept'));
    await press();
    await question();
    await userEvent.click(screen.getByRole('checkbox'));

    await userEvent.click(screen.getByRole('button', { name: 'Minimize' }));

    await waitFor(() => {
      expect(tell).toHaveBeenCalledExactlyOnceWith(
        'Scia could not change what closing the window does. Try again.',
      );
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('says that main failed', async () => {
    const { closeWindow, onError, press } = aShell();
    const failure = new Error('no main');
    closeWindow.mockRejectedValue(failure);
    await press();
    await question();

    await userEvent.click(screen.getByRole('button', { name: 'Quit Scia' }));

    await waitFor(() => {
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
    });
  });
});
