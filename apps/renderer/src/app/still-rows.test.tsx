import { act, render, screen } from '@testing-library/react';
import { type ReactNode, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Trail, useStillRows, type View } from './still-rows.ts';

let resized: (height: number) => void = () => undefined;

class Watching implements ResizeObserver {
  constructor(told: ResizeObserverCallback) {
    resized = (height) => {
      act(() => {
        told([{ borderBoxSize: [{ blockSize: height }] } as unknown as ResizeObserverEntry], this);
      });
    };
  }
  observe(): void {
    // The spec says each size itself.
  }
  unobserve(): void {
    // Nothing to stop.
  }
  disconnect(): void {
    // Nothing to stop.
  }
}

const EVERY_ROW: View = ['', '', ''];
const searched = (words: string, filter = ''): View => [filter, '', words];

function Page({
  selecting = false,
  view = EVERY_ROW,
  sameRows = 0,
}: {
  readonly selecting?: boolean;
  readonly view?: View;
  readonly sameRows?: number;
}): ReactNode {
  const scroller = useRef<HTMLDivElement>(null);
  const line = useStillRows(selecting, view, useRef<Trail>([]), scroller, sameRows);
  return (
    <>
      <div ref={line} data-testid="line">
        <input aria-label="Search" />
      </div>
      <div ref={scroller} data-testid="scroller">
        <div data-testid="rows" />
      </div>
    </>
  );
}

const line = () => screen.getByTestId('line');
const scroller = () => screen.getByTestId('scroller');
const rows = () => screen.getByTestId('rows');

// The line's height as the page lays it out, whatever the observer was told.
function drawn(height: number): void {
  line().getBoundingClientRect = () => new DOMRect(0, 0, 0, height);
}

function endsAt(top: number): void {
  Object.defineProperty(scroller(), 'scrollHeight', { configurable: true, value: top });
}

function scrolledTo(top: number): void {
  scroller().scrollTop = top;
  scroller().dispatchEvent(new Event('scroll'));
}

const frame = () => new Promise(requestAnimationFrame);

describe('useStillRows', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', Watching);
  });

  it('keeps the line as tall as it was at rest while rows are selected, and lets it go after', () => {
    const { rerender } = render(<Page selecting={false} />);
    resized(72);

    rerender(<Page selecting />);
    expect(line()).toHaveStyle({ minHeight: '72px' });

    rerender(<Page selecting={false} />);
    expect(line().style.minHeight).toBe('');
  });

  it('scrolls the list by what the bar takes, with room to scroll in a short list, and back', () => {
    const { rerender } = render(<Page selecting={false} />);
    resized(32);
    rerender(<Page selecting />);

    resized(72);
    expect(scroller().scrollTop).toBe(40);
    expect(rows().style.minHeight).toBe('calc(100% + 40px)');

    rerender(<Page selecting={false} />);
    resized(32);
    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });

  it('keeps a scroll made as the line changes, such as a row brought into sight by its focus', () => {
    const { rerender } = render(<Page selecting={false} />);
    resized(32);
    endsAt(2000);
    scroller().scrollTop = 500;
    rerender(<Page selecting />);

    scroller().scrollTop = 564;
    resized(72);
    expect(scroller().scrollTop).toBe(604);

    scroller().scrollTop = 540;
    resized(32);
    expect(scroller().scrollTop).toBe(500);
  });

  it('leaves a list at its top at its top for a row that is added, and any other to the browser', () => {
    const { rerender } = render(<Page selecting={false} />);
    resized(32);
    rerender(<Page selecting />);
    resized(72);
    expect(rows().style.overflowAnchor).toBe('none');
    resized(32);
    expect(rows().style.overflowAnchor).toBe('');

    scroller().scrollTop = 500;
    resized(72);
    expect(rows().style.overflowAnchor).toBe('');
  });

  it('gives the rows back to the browser once the person scrolls away from the top', () => {
    const { rerender } = render(<Page selecting={false} />);
    resized(32);
    rerender(<Page selecting />);
    resized(72);

    scrolledTo(200);

    expect(rows().style.overflowAnchor).toBe('');
  });

  it('counts from where the end of the list was before the browser cut its scroll short', () => {
    const { rerender } = render(<Page selecting={false} />);
    drawn(32);
    resized(32);
    rerender(<Page selecting />);
    drawn(72);
    resized(72);
    scrolledTo(540);

    // The area grows by 40 as the line gives them back: the list ends 40 px sooner, and the
    // browser has moved the scroll there, and said so, before the observer is told.
    drawn(32);
    endsAt(500);
    scrolledTo(500);
    resized(32);

    expect(scroller().scrollTop).toBe(500);
  });

  it('holds the rows as the search opens in the line', () => {
    render(<Page selecting={false} />);
    resized(32);

    screen.getByRole('textbox', { name: 'Search' }).focus();
    resized(72);

    expect(scroller().scrollTop).toBe(40);
  });

  it('gives the room back once the search narrows the list, so that its first match is whole', () => {
    const { rerender } = render(<Page />);
    resized(32);
    screen.getByRole('textbox', { name: 'Search' }).focus();
    resized(72);

    rerender(<Page view={searched('a')} />);

    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });

  it('shows the first match whole when the search opens and narrows before the observer is told', () => {
    const { rerender } = render(<Page />);
    drawn(32);
    resized(32);
    screen.getByRole('textbox', { name: 'Search' }).focus();
    drawn(72);

    rerender(<Page view={searched('a')} />);
    resized(72);

    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });

  describe('as what the list shows changes (#544)', () => {
    const inProgress: View = ['in-progress', '', ''];
    const completed: View = ['completed', '', ''];

    it('shows it from its first row, each time', () => {
      const { rerender } = render(<Page />);

      for (const view of [searched('a'), searched('ab'), ['', 'video', ''], inProgress]) {
        scrolledTo(3000);
        rerender(<Page view={view} />);
        expect(scroller().scrollTop, view.join()).toBe(0);
      }
    });

    it('shows every row again where they were left', () => {
      const { rerender } = render(<Page />);
      scrolledTo(3000);

      rerender(<Page view={searched('a')} />);
      scrolledTo(200);
      rerender(<Page view={searched('a', 'in-progress')} />);
      rerender(<Page view={inProgress} />);
      expect(scroller().scrollTop, 'A filter not left scrolled').toBe(0);
      rerender(<Page />);

      expect(scroller().scrollTop).toBe(3000);
    });

    it('shows a filter where it was left once its search is cleared, and not from another filter', () => {
      const { rerender } = render(<Page view={inProgress} />);
      scrolledTo(900);

      rerender(<Page view={searched('a', 'in-progress')} />);
      rerender(<Page view={inProgress} />);
      expect(scroller().scrollTop, 'Its search cleared').toBe(900);

      rerender(<Page view={completed} />);
      rerender(<Page view={inProgress} />);
      expect(scroller().scrollTop, 'Back from another filter').toBe(0);
    });

    it('leaves the rows where they are when it widened by itself over the same ones (#900)', () => {
      const { rerender } = render(<Page />);
      drawn(32);
      resized(32);
      rerender(<Page view={searched('a')} />);
      rerender(<Page view={searched('a')} selecting />);
      drawn(72);
      resized(72);
      scrolledTo(200);

      rerender(<Page selecting sameRows={1} />);
      expect(scroller().scrollTop).toBe(200);
      expect(rows().style.minHeight, 'What the bar took is still owed').not.toBe('');

      rerender(<Page view={searched('b')} selecting sameRows={1} />);
      rerender(<Page selecting sameRows={1} />);
      expect(scroller().scrollTop, 'Where it was left, without the bar').toBe(160);
    });

    it('shows its first row when something else narrows it as it widens', () => {
      const { rerender } = render(<Page view={inProgress} />);
      scrolledTo(200);

      rerender(<Page view={searched('a')} sameRows={1} />);

      expect(scroller().scrollTop).toBe(0);
    });

    it('counts where the rows were without what the open search took', () => {
      const { rerender } = render(<Page />);
      drawn(32);
      resized(32);
      scrolledTo(3000);
      screen.getByRole('textbox', { name: 'Search' }).focus();
      drawn(72);
      resized(72);
      expect(scroller().scrollTop).toBe(3040);

      rerender(<Page view={searched('a')} />);
      expect(scroller().scrollTop, 'The search').toBe(0);
      rerender(<Page />);

      expect(scroller().scrollTop).toBe(3000);
    });
  });

  it('covers no row when the line grows once the search has opened (#545)', async () => {
    render(<Page />);
    drawn(32);
    resized(32);
    const search = screen.getByRole('textbox', { name: 'Search' });
    search.focus();
    await frame();
    await frame();
    // The window comes back to the front, and gives its field the focus again.
    search.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    drawn(72);
    resized(72);

    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });

  it('covers no row when the line grows at rest', () => {
    render(<Page selecting={false} />);
    resized(32);

    resized(72);

    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });
});
