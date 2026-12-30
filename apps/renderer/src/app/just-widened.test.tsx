import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTLE_MS, useJustWidened } from './just-widened.ts';

describe('useJustWidened (#924)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  interface Props {
    readonly scopeKey: string;
    readonly whole: boolean;
    readonly byItself?: number;
  }
  const widening = (scopeKey: string, whole: boolean) =>
    renderHook<() => boolean, Props>(
      (props) => useJustWidened(props.scopeKey, props.whole, props.byItself ?? 0),
      {
        initialProps: { scopeKey, whole },
      },
    );

  it('says so for a moment once the same scope gives way to the whole list, also as the page is drawn again', () => {
    const { result, rerender } = widening('video', false);
    expect(result.current()).toBe(false);

    rerender({ scopeKey: 'video', whole: true });
    expect(result.current()).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SETTLE_MS - 1);
    });
    rerender({ scopeKey: 'video', whole: true });
    expect(result.current()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current()).toBe(false);
  });

  it('says nothing of a scope the person changed, nor of one that narrows', () => {
    const { result, rerender } = widening('video', false);

    rerender({ scopeKey: 'image', whole: true });
    expect(result.current()).toBe(false);
    rerender({ scopeKey: 'image', whole: false });
    expect(result.current()).toBe(false);
  });

  it('forgets the moment once the person changes the scope', () => {
    const { result, rerender } = widening('video', false);
    rerender({ scopeKey: 'video', whole: true });

    rerender({ scopeKey: 'image', whole: false });

    expect(result.current()).toBe(false);
  });

  it('says so once the scope went by itself, whatever is left to act on', () => {
    const { result, rerender } = widening('video reddit', false);

    rerender({ scopeKey: 'video', whole: false, byItself: 1 });
    expect(result.current()).toBe(true);

    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });
    rerender({ scopeKey: 'video', whole: false, byItself: 1 });
    expect(result.current()).toBe(false);
  });

  it('says nothing of a scope emptied that had nothing in it', () => {
    const { result, rerender } = widening('', false);

    rerender({ scopeKey: '', whole: false, byItself: 1 });

    expect(result.current()).toBe(false);
  });

  it('says nothing of a page that opens on the whole list', () => {
    expect(widening('video', true).result.current()).toBe(false);
  });
});
