import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmButton, type ConfirmButtonHandle } from './confirm-button.tsx';
import { InGrid } from './in-grid.ts';

function aButton(onConfirm: () => void, confirmLabel: string | undefined = 'Run') {
  return (
    <>
      <ConfirmButton label="Open" confirmLabel={confirmLabel} onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>
      <button type="button">Elsewhere</button>
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ConfirmButton', () => {
  it('does it at the second press, and is one button all along: the focus never leaves it', async () => {
    const onConfirm = vi.fn();
    render(aButton(onConfirm));

    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('takes a key held down as one press: it asks, and does not answer itself', async () => {
    const onConfirm = vi.fn();
    render(aButton(onConfirm));

    await userEvent.tab();
    await userEvent.keyboard('{Enter>5/}');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
  });

  it('refuses the repeats of Enter alone: a held Tab walks on through it', async () => {
    render(
      <>
        <button type="button">Before</button>
        {aButton(vi.fn())}
      </>,
    );
    screen.getByRole('button', { name: 'Before' }).focus();

    await userEvent.keyboard('{Tab>2/}');

    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('takes a double click as one press', async () => {
    const onConfirm = vi.fn();
    render(aButton(onConfirm));

    await userEvent.dblClick(screen.getByRole('button', { name: 'Open' }));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument();
  });

  it('asks for as long as the focus is on it, however long that is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onConfirm = vi.fn();
    render(aButton(onConfirm));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    await user.tab();
    await user.keyboard('{Enter}');
    act(() => {
      vi.advanceTimersByTime(60 * 60_000);
    });

    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
    expect(onConfirm).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('takes Escape for a no: the question goes, the focus stays, and nothing around it hears the key', async () => {
    const onConfirm = vi.fn();
    const around = vi.fn<(event: { readonly key: string }) => void>();
    render(<div onKeyDown={around}>{aButton(onConfirm)}</div>);
    document.addEventListener('keydown', around);

    await userEvent.tab();
    await userEvent.keyboard('{Enter}');
    around.mockClear();
    await userEvent.keyboard('{Escape}');

    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
    expect(around).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Open' }), {
      key: 'Escape',
      repeat: true,
    });
    expect(around).not.toHaveBeenCalled();

    // With nothing asked, the key is of whatever is around the button.
    await userEvent.keyboard('{Escape}');
    expect(around).toHaveBeenCalledWith(expect.objectContaining({ key: 'Escape' }));
    document.removeEventListener('keydown', around);
  });

  // The window's blur leaves the button the document's focus: someone who comes back to the window
  // finds no question asked before they left.
  it('goes back when the window loses the activation', async () => {
    render(aButton(vi.fn()));
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));

    fireEvent.blur(screen.getByRole('button', { name: 'Run' }));

    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('goes back when the focus leaves it', async () => {
    const onConfirm = vi.fn();
    render(aButton(onConfirm));

    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  // Quick presses on a list whose rows leave: each lands on the button that slid under the
  // pointer, which has seen none of the presses before it.
  it('counts a press as repeated only if it saw the one before: the second click of a double click begun elsewhere is a first press', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmButton label="Remove from list" confirmLabel={undefined} onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }), { detail: 2 });

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('while it asks, takes no later press of a burst as the answer, whoever saw the burst begin', () => {
    const onConfirm = vi.fn();
    const handle: { current: ConfirmButtonHandle | null } = { current: null };
    render(
      <ConfirmButton ref={handle} label="Open" confirmLabel="Run" onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>,
    );

    act(() => {
      handle.current?.press();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }), { detail: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }), { detail: 3 });

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('forgets a press after a moment: it is not the beginning of a burst that comes later', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(
      <ConfirmButton label="Remove from list" confirmLabel={undefined} onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>,
    );
    const button = screen.getByRole('button', { name: 'Remove from list' });

    fireEvent.click(button, { detail: 1 });
    vi.advanceTimersByTime(5000);
    // The second press of a burst begun on the row above, long after this button's own press.
    fireEvent.click(button, { detail: 2 });

    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('never answers its own question when pressed from elsewhere', async () => {
    const onConfirm = vi.fn();
    const handle: { current: ConfirmButtonHandle | null } = { current: null };
    render(
      <ConfirmButton ref={handle} label="Open" confirmLabel="Run" onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>,
    );

    act(() => {
      handle.current?.press();
    });
    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
    act(() => {
      handle.current?.press();
    });

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument();
  });

  it('with nothing to ask, does it at the first press — once, however the press is repeated', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmButton label="Open" confirmLabel={undefined} onConfirm={onConfirm}>
        <svg aria-hidden="true" />
      </ConfirmButton>,
    );

    await userEvent.tab();
    await userEvent.keyboard('{Enter>5/}');
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Open' }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it('drops a question whose subject changed, keeps the focus, and asks again at the next press (#924)', async () => {
    const onConfirm = vi.fn();
    const about = (subject: string, confirmLabel = 'Clear 3 completed') => (
      <ConfirmButton shape="word" about={subject} confirmLabel={confirmLabel} onConfirm={onConfirm}>
        Clear matching
      </ConfirmButton>
    );
    const { rerender } = render(about('video'));
    const button = screen.getByRole('button', { name: 'Clear matching' });
    await userEvent.click(button);

    // What it counts may change under it: the question is the same.
    rerender(about('video', 'Clear 4 completed'));
    expect(button).toHaveAccessibleName('Clear 4 completed');

    rerender(about('image', 'Clear 4 completed'));
    expect(button).toHaveAccessibleName('Clear matching');
    expect(button).toHaveFocus();

    await userEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName('Clear 4 completed');
    await userEvent.click(button);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('as a word beside other text buttons, is named by its word and asks in place (#215)', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmButton shape="word" confirmLabel="Clear 3 completed" onConfirm={onConfirm}>
        Clear completed
      </ConfirmButton>,
    );
    const button = screen.getByRole('button', { name: 'Clear completed' });
    // Its word says it: no tooltip repeats it.
    expect(button).not.toHaveAttribute('data-tip');
    expect(button).not.toHaveAttribute('aria-label');
    // The question is laid out beside the word from the start, hidden, so that the button is as
    // wide as it already; the E2E suite measures the box.
    expect(within(button).getByText('Clear 3 completed')).toHaveAttribute('aria-hidden', 'true');

    await userEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName('Clear 3 completed');
    expect(within(button).getByText('Clear completed')).toHaveAttribute('aria-hidden', 'true');
    await userEvent.click(button);

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(button).toHaveAccessibleName('Clear completed');
  });

  it('asks in the colour of what cannot be undone when it throws something away, its tooltip gone while it asks', async () => {
    render(
      <ConfirmButton
        label="Delete"
        confirmLabel="Cancel and delete"
        destructive
        onConfirm={vi.fn()}
      >
        ×
      </ConfirmButton>,
    );
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toHaveAttribute('data-tip', 'Delete');

    await userEvent.click(button);

    expect(button).toHaveAccessibleName('Cancel and delete');
    expect(button).toHaveAttribute('data-variant', 'destructive');
    expect(button).not.toHaveAttribute('data-tip');
  });

  it('as a word, asks in the colour of what cannot be undone when it throws something away (#411)', async () => {
    render(
      <>
        <ConfirmButton
          shape="word"
          confirmLabel="Delete 3 unfinished"
          destructive
          onConfirm={vi.fn()}
        >
          Remove
        </ConfirmButton>
        <ConfirmButton shape="word" confirmLabel="Remove 5" onConfirm={vi.fn()}>
          Keep
        </ConfirmButton>
      </>,
    );
    const destructive = screen.getByRole('button', { name: 'Remove' });
    const plain = screen.getByRole('button', { name: 'Keep' });
    // At rest it is a text button like any other.
    expect(destructive).toHaveAttribute('data-variant', 'secondary');
    expect(destructive).not.toHaveAttribute('data-variant', 'destructive');

    await userEvent.click(destructive);
    expect(destructive).toHaveAccessibleName('Delete 3 unfinished');
    expect(destructive).toHaveAttribute('data-variant', 'destructive');

    await userEvent.click(plain);
    expect(plain).toHaveAccessibleName('Remove 5');
    expect(plain).toHaveAttribute('data-variant', 'secondary');
    expect(plain).not.toHaveAttribute('data-variant', 'destructive');
  });

  it('asks on the tonal ground when nothing is thrown away', async () => {
    render(aButton(vi.fn()));

    await userEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(screen.getByRole('button', { name: 'Run' })).toHaveAttribute(
      'data-variant',
      'secondary',
    );
    expect(screen.getByRole('button', { name: 'Run' })).not.toHaveAttribute(
      'data-variant',
      'destructive',
    );
  });

  it('inside a grid, leaves the Tab order in both shapes; outside, stays in it', async () => {
    function both() {
      return (
        <>
          <button type="button">Before</button>
          <ConfirmButton label="Remove" confirmLabel="Remove 3" onConfirm={vi.fn()}>
            <svg aria-hidden="true" />
          </ConfirmButton>
          <ConfirmButton shape="word" confirmLabel="Clear 3 completed" onConfirm={vi.fn()}>
            Clear completed
          </ConfirmButton>
          <button type="button">After</button>
        </>
      );
    }
    const view = render(<InGrid value>{both()}</InGrid>);

    expect(screen.getByRole('button', { name: 'Remove' })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('button', { name: 'Clear completed' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    view.unmount();

    render(both());
    expect(screen.getByRole('button', { name: 'Remove' })).not.toHaveAttribute('tabindex');
    expect(screen.getByRole('button', { name: 'Clear completed' })).not.toHaveAttribute('tabindex');
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });
});
