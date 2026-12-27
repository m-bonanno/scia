import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPINS_AFTER_MS, usePressSpins } from './press-spins.ts';

function Waiting({ name, busy, ask }: { name: string; busy: boolean; ask: () => void }): ReactNode {
  const { spins, pressed } = usePressSpins(busy);
  return (
    <button
      type="button"
      aria-busy={spins}
      onClick={() => {
        pressed();
        ask();
      }}
    >
      {name}
    </button>
  );
}

// Two buttons that wait for the same answer, which `answer` gives.
function Pair(): ReactNode {
  const [busy, setBusy] = useState(false);
  const ask = () => {
    setBusy(true);
  };
  return (
    <>
      <Waiting name="One" busy={busy} ask={ask} />
      <Waiting name="Other" busy={busy} ask={ask} />
      <button
        type="button"
        onClick={() => {
          setBusy(false);
        }}
      >
        answer
      </button>
    </>
  );
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const spinning = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-busy') === 'true')
    .map((button) => button.textContent);
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('usePressSpins', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    render(<Pair />);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('spins the button pressed alone, and stops at the answer', () => {
    press('One');
    wait(SPINS_AFTER_MS);

    expect(spinning()).toEqual(['One']);
    press('answer');
    expect(spinning()).toEqual([]);
  });

  it('spins for no answer that comes at once, nor later for it', () => {
    press('One');
    wait(SPINS_AFTER_MS - 1);
    expect(spinning()).toEqual([]);

    press('answer');
    wait(SPINS_AFTER_MS * 2);
    expect(spinning()).toEqual([]);
  });

  it('forgets a press answered: the next wait is the other button’s', () => {
    press('One');
    wait(SPINS_AFTER_MS);
    press('answer');

    press('Other');
    wait(SPINS_AFTER_MS);

    expect(spinning()).toEqual(['Other']);
  });
});
