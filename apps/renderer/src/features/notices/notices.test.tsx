import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissals, noticesShown } from '@/test/notices.ts';
import { NOTICE_MS } from './notice-limits.ts';
import { Notices } from './notices.tsx';
import { useNotices } from './use-notices.tsx';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const unheard = () => undefined;

// The page as it uses them: what it was told, and what it says itself while it is true.
function Page({
  standing = null,
  onHeight = unheard,
  layer = null,
}: {
  readonly standing?: string | null;
  readonly onHeight?: (px: number) => void;
  readonly layer?: HTMLElement | null;
}) {
  const { manager, tell } = useNotices(standing);
  return (
    <>
      <input aria-label="Links to download" />
      {['one', 'two', 'three', 'four'].map((text) => (
        <button
          key={text}
          type="button"
          onClick={() => {
            tell(text);
          }}
        >
          {`tell ${text}`}
        </button>
      ))}
      <Notices
        manager={manager}
        onHeight={onHeight}
        home={() => screen.getByRole('textbox', { name: 'Links to download' })}
        layer={layer}
      />
    </>
  );
}

function tell(...texts: string[]): void {
  for (const text of texts) fireEvent.click(screen.getByRole('button', { name: `tell ${text}` }));
}

function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

// What ViraUI draws leaving is gone within a second.
const LEFT_MS = 1000;
const said = () =>
  noticesShown().map(
    (notice) =>
      document.getElementById(notice.getAttribute('aria-labelledby') ?? '')?.textContent ?? '',
  );
const heard = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);
const field = () => screen.getByRole('textbox', { name: 'Links to download' });
const region = () => screen.getByRole('region', { name: 'Notifications' });

function dismissOf(text: string): HTMLElement {
  const notice = noticesShown().find((shown) => shown.textContent.includes(text));
  const button = notice === undefined ? undefined : dismissals(notice)[0];
  if (button === undefined) throw new Error(`No notice says "${text}".`);
  return button;
}

describe('the notices', () => {
  it('say what went wrong as an alert, which goes by itself in its time and not before', () => {
    render(<Page />);

    tell('one');
    expect(said()).toEqual(['one']);
    expect(heard()).toEqual(['one']);

    pass(NOTICE_MS - 1);
    expect(noticesShown()).toHaveLength(1);
    pass(1 + LEFT_MS);
    expect(noticesShown()).toHaveLength(0);
  });

  it('stay while the pointer is on them', () => {
    render(<Page />);
    tell('one');

    fireEvent.mouseEnter(region());
    pass(NOTICE_MS * 3);
    expect(said()).toEqual(['one']);

    fireEvent.mouseLeave(region());
    pass(NOTICE_MS + LEFT_MS);
    expect(noticesShown()).toHaveLength(0);
  });

  it('say the same thing once: told again, its time starts again and it is heard again', () => {
    render(<Page />);
    tell('one');
    const first = screen.getByRole('alert').querySelector('span');
    pass(NOTICE_MS - 1000);

    tell('one');
    expect(said()).toEqual(['one']);
    expect(screen.getByRole('alert').querySelector('span')).not.toBe(first);

    pass(NOTICE_MS - 1000);
    expect(said()).toEqual(['one']);
    pass(1000 + LEFT_MS);
    expect(noticesShown()).toHaveLength(0);
  });

  it('put the newest in front, and take no more than three within reach', () => {
    render(<Page />);

    tell('one', 'two', 'three', 'four');

    expect(said()).toEqual(['four', 'three', 'two', 'one']);
    expect(noticesShown().map((notice) => notice.hasAttribute('inert'))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('hand the focus of one past the limit to the newest', () => {
    render(<Page />);
    tell('one', 'two', 'three');
    act(() => {
      dismissOf('one').focus();
    });

    tell('four');

    expect(noticesShown()[0]).toHaveFocus();
    expect(said()[0]).toBe('four');
  });

  it('say nothing the page says itself, and let go of it as the page begins to', () => {
    const { rerender } = render(<Page />);
    tell('one', 'two');

    rerender(<Page standing="one" />);
    pass(LEFT_MS);
    expect(said()).toEqual(['two']);
    tell('one');
    expect(said()).toEqual(['two']);

    rerender(<Page />);
    tell('one');
    expect(said()).toEqual(['one', 'two']);
  });

  it('hand the focus of the last one dismissed by the keyboard to the page', () => {
    render(<Page />);
    tell('one');
    act(() => {
      dismissOf('one').focus();
    });

    fireEvent.keyDown(dismissOf('one'), { key: 'Enter' });
    fireEvent.click(dismissOf('one'));
    pass(LEFT_MS);

    expect(field()).toHaveFocus();
    // The Enter still held would press what the focus went to.
    expect(fireEvent.keyDown(field(), { key: 'Enter', repeat: true })).toBe(false);
    fireEvent.keyUp(field(), { key: 'Enter' });
  });

  it('keep Escape to themselves: it closes the notice and nothing under it', () => {
    const under = vi.fn();
    document.addEventListener('keydown', under);
    render(<Page />);
    tell('one');
    act(() => {
      dismissOf('one').focus();
    });

    fireEvent.keyDown(dismissOf('one'), { key: 'Escape' });
    pass(LEFT_MS);

    document.removeEventListener('keydown', under);
    expect(noticesShown()).toHaveLength(0);
    expect(under).not.toHaveBeenCalled();
  });

  it('are drawn in the layer they are given, with the time they had left', () => {
    const layer = document.createElement('div');
    document.body.append(layer);
    const { rerender } = render(<Page />);
    tell('one');
    pass(NOTICE_MS - 1000);

    rerender(<Page layer={layer} />);
    expect(layer).toContainElement(noticesShown()[0] ?? null);

    pass(1000 + LEFT_MS);
    expect(noticesShown()).toHaveLength(0);
    layer.remove();
  });

  // jsdom lays nothing out: a notice is as tall as the spec says.
  it('tell the page how much of the window they take, and nothing once they are gone', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(70);
    const style = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const read = style(element, pseudo);
      if (element.getAttribute('aria-label') === 'Notifications') read.bottom = '16px';
      return read;
    });
    const onHeight = vi.fn();
    render(<Page onHeight={onHeight} />);
    expect(onHeight).toHaveBeenLastCalledWith(0);

    tell('one');
    expect(onHeight).toHaveBeenLastCalledWith(102);

    pass(NOTICE_MS + LEFT_MS);
    expect(onHeight).toHaveBeenLastCalledWith(0);
  });
});
