import { act, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStillRows } from './still-rows.ts';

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

function Page({
  selecting,
  narrowing = '',
}: {
  readonly selecting: boolean;
  readonly narrowing?: string;
}): ReactNode {
  const { line, rows } = useStillRows(selecting, narrowing);
  return (
    <>
      <div ref={line} data-testid="line">
        <input aria-label="Search" />
      </div>
      <div data-testid="scroller">
        <div ref={rows} data-testid="rows" />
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
    const { rerender } = render(<Page selecting={false} narrowing="" />);
    resized(32);
    screen.getByRole('textbox', { name: 'Search' }).focus();
    resized(72);

    rerender(<Page selecting={false} narrowing="a" />);

    expect(scroller().scrollTop).toBe(0);
    expect(rows().style.minHeight).toBe('');
  });

  it('shows the first match whole when the search opens and narrows before the observer is told', () => {
    const { rerender } = render(<Page selecting={false} narrowing="" />);
    drawn(32);
    resized(32);
    screen.getByRole('textbox', { name: 'Search' }).focus();
    drawn(72);

    rerender(<Page selecting={false} narrowing="a" />);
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
