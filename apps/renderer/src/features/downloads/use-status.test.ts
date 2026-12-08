import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_MS, useStatus } from './use-status.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useStatus, the list following the gestures (#336)', () => {
  it('says a sentence of the list at once when nothing was said', () => {
    const { result } = renderHook(() => useStatus());

    act(() => {
      result.current.follow('Download failed: a.mkv.');
    });

    expect(result.current.text).toBe('Download failed: a.mkv.');
  });

  it('says it after a sentence of a gesture still waiting, and leaves that one its time', () => {
    const { result } = renderHook(() => useStatus());

    act(() => {
      result.current.sayLater('1 selected');
      result.current.follow('Download failed: a.mkv.');
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current.text).toBe('1 selected');
    act(() => {
      vi.advanceTimersByTime(HOLD_MS - 1);
    });
    expect(result.current.text).toBe('1 selected');
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(result.current.text).toBe('Download failed: a.mkv.');
  });

  it('waits for a sentence just said, and is not dropped by a gesture said meanwhile', () => {
    const { result } = renderHook(() => useStatus());

    act(() => {
      result.current.say('Paused 3 downloads.');
      result.current.follow('Download failed: a.mkv.');
    });
    expect(result.current.text).toBe('Paused 3 downloads.');
    act(() => {
      vi.advanceTimersByTime(HOLD_MS / 2);
      result.current.say('Copied 1 name.');
    });
    act(() => {
      vi.advanceTimersByTime(HOLD_MS - 1);
    });
    expect(result.current.text).toBe('Copied 1 name.');
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(result.current.text).toBe('Download failed: a.mkv.');
  });

  it('joins two sentences of the list that wait, rather than losing the first', () => {
    const { result } = renderHook(() => useStatus());

    act(() => {
      result.current.say('Paused 3 downloads.');
      result.current.follow('Download failed: a.mkv.');
      result.current.follow('Added 2 links.');
    });
    act(() => {
      vi.advanceTimersByTime(HOLD_MS);
    });

    expect(result.current.text).toBe('Download failed: a.mkv. Added 2 links.');
    act(() => {
      vi.advanceTimersByTime(HOLD_MS * 2);
    });
    expect(result.current.text).toBe('Download failed: a.mkv. Added 2 links.');
  });
});
