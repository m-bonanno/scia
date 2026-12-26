import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CutText } from './cut-text.tsx';
import { Tips } from './tips.tsx';

const tip = () => screen.queryByRole('tooltip');
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
// Not user-event's: it says at every step that the pointer left the window.
const goTo = (element: Element, at = { clientX: 500, clientY: 500 }) =>
  fireEvent.pointerMove(element, at);
const restOn = (element: Element) => {
  goTo(element);
  wait(600);
};

const aPage = (label: string | null = 'Pause', rows = 1) => (
  <>
    {label !== null && (
      <button type="button" data-tip={label} aria-label="First">
        <svg />
      </button>
    )}
    <button type="button" data-tip="Remove (Delete)" aria-label="Remove" />
    <p>Elsewhere</p>
    <ul>
      {Array.from({ length: rows }, (_, row) => (
        <li key={row} />
      ))}
    </ul>
    <Tips />
  </>
);
const first = () => screen.getByRole('button', { name: 'First' });
const remove = () => screen.getByRole('button', { name: 'Remove' });
const elsewhere = () => screen.getByText('Elsewhere');

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, 'getAnimations');
});
// jsdom animates nothing, so a tip that closes is gone: here its fade does not end.
const fadeForever = () => {
  Element.prototype.getAnimations = () => [
    { playState: 'running', finished: new Promise(() => undefined) } as unknown as Animation,
  ];
};
const aPerson = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

describe('Tips', () => {
  it('says what a control does once the pointer has rested on it, and goes when it leaves', () => {
    render(aPage());

    goTo(first());
    wait(500);
    expect(tip()).toBeNull();
    wait(100);
    expect(tip()).toHaveTextContent('Pause');

    goTo(elsewhere());
    wait(300);
    expect(tip()).toBeNull();
  });

  it('goes when the pointer leaves, though the page changes in the meantime', async () => {
    const { rerender } = render(aPage());
    restOn(first());
    expect(tip()).toHaveTextContent('Pause');

    goTo(elsewhere());
    await act(async () => {
      rerender(aPage('Pause', 2));
    });
    wait(300);

    expect(tip()).toBeNull();
  });

  it('goes from a control to the next at once', () => {
    render(aPage());
    restOn(first());

    goTo(remove());

    expect(tip()).toHaveTextContent('Remove (Delete)');
  });

  it('stays while the pointer is on it, and goes when it leaves it', () => {
    render(aPage());
    restOn(first());

    vi.spyOn(tip()!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 80, 40));

    // Its presses are for what it lies over, so the pointer is on that and not on the tip.
    goTo(elsewhere());
    wait(100);
    goTo(elsewhere(), { clientX: 120, clientY: 120 });
    wait(5000);
    expect(tip()).toHaveTextContent('Pause');

    goTo(elsewhere());
    wait(300);
    expect(tip()).toBeNull();
  });

  it('goes at once with a pointer that leaves the window', () => {
    render(aPage());
    restOn(first());
    expect(tip()).toHaveTextContent('Pause');

    fireEvent.pointerOut(first(), { relatedTarget: null });
    wait(100);
    expect(tip()).toBeNull();

    restOn(first());
    expect(tip()).toHaveTextContent('Pause');
  });

  it('stays as the pointer goes from the control onto its icon', () => {
    render(aPage());
    restOn(first());

    fireEvent.pointerOut(first(), { relatedTarget: first().querySelector('svg') });
    wait(300);

    expect(tip()).toHaveTextContent('Pause');
  });

  it('opens at once on the control the keyboard reaches, and goes as the focus does', async () => {
    render(aPage());

    await aPerson().tab();
    expect(tip()).toHaveTextContent('Pause');

    act(() => {
      first().blur();
    });
    wait(100);
    expect(tip()).toBeNull();
  });

  it('does not open on a control a click gives the focus to', async () => {
    render(aPage());

    await aPerson().click(first());
    wait(1000);

    expect(first()).toHaveFocus();
    expect(tip()).toBeNull();
  });

  it('does not open again as the window is activated with the focus where it was', async () => {
    render(aPage());
    const user = aPerson();
    await user.tab();
    expect(tip()).toHaveTextContent('Pause');

    fireEvent.focusOut(first());
    fireEvent.blur(window);
    fireEvent.focusIn(first());
    wait(100);
    expect(tip()).toBeNull();

    await user.tab();
    expect(tip()).toHaveTextContent('Remove (Delete)');
  });

  it('is closed by a key, which does its own work at that press', async () => {
    const answered = vi.fn();
    const answer = (event: KeyboardEvent) => {
      if (!event.defaultPrevented) answered(event.key);
    };
    // Past every listener of the page's: Base UI's is on the document.
    window.addEventListener('keydown', answer);
    render(aPage());
    restOn(first());
    expect(tip()).toHaveTextContent('Pause');

    await aPerson().keyboard('{Escape}');
    wait(100);

    expect(tip()).toBeNull();
    expect(answered).toHaveBeenCalledExactlyOnceWith('Escape');
    window.removeEventListener('keydown', answer);
  });

  it.each([
    ['a press', () => fireEvent.pointerDown(first())],
    ['the wheel', () => fireEvent.wheel(first())],
  ])('is closed by %s, and stays closed until the pointer has left', (_, does) => {
    render(aPage());
    restOn(first());
    expect(tip()).toHaveTextContent('Pause');

    does();
    restOn(first().querySelector('svg')!);
    expect(tip()).toBeNull();

    goTo(elsewhere());
    goTo(first());
    wait(300);
    does();
    wait(1000);
    expect(tip()).toBeNull();

    goTo(elsewhere());
    restOn(first());
    expect(tip()).toHaveTextContent('Pause');
  });

  it('does not open while a button is held down, or under a finger', () => {
    render(aPage());

    fireEvent.pointerMove(first(), { buttons: 1 });
    wait(5000);
    expect(tip()).toBeNull();

    fireEvent.pointerMove(first(), { pointerType: 'touch' });
    wait(5000);
    expect(tip()).toBeNull();
  });

  it('says the new words of a control that changes, and goes with one that leaves', async () => {
    fadeForever();
    const { rerender } = render(aPage());
    restOn(first());

    await act(async () => {
      rerender(aPage('Resume'));
    });
    expect(tip()).toHaveTextContent('Resume');

    await act(async () => {
      rerender(aPage(null));
    });
    // Not even while it fades: with nothing to stand by, it would slide to the page's corner.
    expect(tip()).toBeNull();
  });

  it('goes at once with a control that leaves at its own press, though it was fading', async () => {
    fadeForever();
    const { rerender } = render(aPage());
    await aPerson().tab();
    expect(tip()).toHaveTextContent('Pause');

    fireEvent.keyDown(first(), { key: 'Enter' });
    expect(tip()).toHaveTextContent('Pause');
    await act(async () => {
      rerender(aPage(null));
    });

    expect(tip()).toBeNull();
  });

  it('opens on the next control though the one before leaves meanwhile', async () => {
    const { rerender } = render(aPage());
    restOn(first());
    fireEvent.pointerDown(first());

    goTo(remove());
    await act(async () => {
      rerender(aPage(null));
    });
    wait(600);

    expect(tip()).toHaveTextContent('Remove (Delete)');
  });

  it('is drawn inside the sheet that holds its control, or it would be behind it', async () => {
    render(
      <>
        <div role="dialog">
          <button type="button" data-tip="Close" />
        </div>
        <Tips />
      </>,
    );

    await aPerson().tab();

    expect(screen.getByRole('dialog')).toContainElement(tip());
  });

  it('says the whole of a text cut short, and nothing of one that is not', async () => {
    render(
      <>
        <CutText>short.mp4</CutText>
        <CutText>a-very-long-name.mp4</CutText>
        <Tips />
      </>,
    );
    const cut = screen.getByText('a-very-long-name.mp4');
    vi.spyOn(cut, 'scrollWidth', 'get').mockReturnValue(40);

    restOn(screen.getByText('short.mp4'));
    expect(tip()).toBeNull();

    restOn(cut);
    expect(tip()).toHaveTextContent('a-very-long-name.mp4');
  });

  it('says a line again as it changes under its open tip, without the words for a screen reader alone', async () => {
    const line = (files: string) => (
      <>
        <CutText whole={`${files} · Downloading`}>
          <span data-testid="line">{files}</span> · Downloading
        </CutText>
        <Tips />
      </>
    );
    const { rerender } = render(line('1/14'));
    const cut = screen.getByTestId('line').closest<HTMLElement>('[data-tip]')!;
    vi.spyOn(cut, 'scrollWidth', 'get').mockReturnValue(40);
    restOn(cut);
    expect(tip()).toHaveTextContent('1/14 · Downloading');

    const heard = () =>
      act(async () => {
        await Promise.resolve();
      });
    // The tip's own arrival is heard first: what follows is the line's.
    await heard();
    rerender(line('2/14'));
    await heard();
    expect(tip()).toHaveTextContent('2/14 · Downloading');
  });

  // As the list's rows, a link's boxes and "Change…" are named and described.
  describe('of a control named or described by a text cut short', () => {
    const controls = (
      <>
        {['one', 'two'].map((row) => (
          <div key={row} role="row" tabIndex={0} aria-labelledby={`${row}-name ${row}-line`}>
            <CutText id={`${row}-name`}>{row}.mp4</CutText>
            <CutText id={`${row}-line`} whole={`${row} of 14 done`}>
              {row}/14
            </CutText>
          </div>
        ))}
        <button type="button" aria-labelledby="words" aria-describedby="folder" />
        <p id="words">
          <CutText>file.srt</CutText> 1 MB
        </p>
        <output id="folder" data-tip="">
          /home/me/Downloads
        </output>
        <Tips />
      </>
    );
    const cut = (...texts: string[]) => {
      for (const text of texts)
        vi.spyOn(screen.getByText(text), 'scrollWidth', 'get').mockReturnValue(40);
    };
    const lines = () => [...tip()!.querySelectorAll('p')].map((line) => line.textContent);

    it('says all that is cut, a line for each, once the focus has rested on it', async () => {
      render(controls);
      cut('one.mp4', 'one/14', 'two/14', 'file.srt', '/home/me/Downloads');
      const user = aPerson();

      await user.tab();
      wait(500);
      expect(tip()).toBeNull();
      wait(100);
      expect(lines()).toEqual(['one.mp4', 'one of 14 done']);

      await user.tab();
      wait(600);
      expect(lines()).toEqual(['two of 14 done']);

      await user.tab();
      wait(600);
      expect(lines()).toEqual(['file.srt', '/home/me/Downloads']);
    });

    it('opens nothing on what the focus goes past, nor where nothing is cut', async () => {
      render(controls);
      cut('one.mp4');
      const user = aPerson();

      await user.tab();
      wait(500);
      await user.tab();
      wait(5000);

      expect(tip()).toBeNull();
    });

    it('opens nothing while a key is held, and its own where it is let go', async () => {
      render(controls);
      cut('one.mp4', 'two/14');
      const user = aPerson();

      await user.keyboard('{Tab>}');
      wait(5000);
      expect(tip()).toBeNull();
      // Its repeats go nowhere at the end of a list: the focus rests on what it reached.
      await user.keyboard('{Shift>}{/Shift}{/Tab}');
      wait(600);
      expect(lines()).toEqual(['one.mp4']);

      await user.keyboard('{Escape}');
      wait(5000);
      expect(tip()).toBeNull();
    });

    it('opens nothing on what a press gives the focus to', async () => {
      render(controls);
      cut('one.mp4');
      const row = screen.getAllByRole('row')[0]!;

      await aPerson().click(row);
      wait(5000);

      expect(row).toHaveFocus();
      expect(tip()).toBeNull();
    });
  });
});
