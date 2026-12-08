import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Filter } from './filters.ts';
import type { ListEntry } from './list-entries.ts';
import { type ShownRow, shownRows } from './selection.ts';
import { useSelection } from './use-selection.ts';
import { aDownload } from '@/test/a-download.ts';

const plain = (id: string): ListEntry => ({ kind: 'download', download: aDownload({ id }) });
const group = (id: string, ...files: string[]): ListEntry => {
  const all = files.map((file) => aDownload({ id: file, group: id }));
  return { kind: 'group', group: { id, name: id }, files: all, shown: all };
};

const rowsOf = (entries: readonly ListEntry[], expanded: readonly string[] = []): ShownRow[] =>
  shownRows({ bundles: [], magnets: [], entries, expanded: new Set(expanded), filter: Filter.All });

const ROWS = rowsOf([plain('a'), group('g', 'f1', 'f2'), plain('b'), plain('c')]);

function selecting(rows: readonly ShownRow[] = ROWS) {
  const onGesture = vi.fn();
  const hook = renderHook(
    ({ shown }: { shown: readonly ShownRow[] }) => useSelection(shown, onGesture),
    { initialProps: { shown: rows } },
  );
  const selected = () => [...hook.result.current.selected].sort();
  return { ...hook, onGesture, selected };
}

describe('useSelection (#411)', () => {
  it('starts with nothing selected and no anchor', () => {
    const { result, selected } = selecting();

    expect(selected()).toEqual([]);
    expect(result.current.anchor).toBeNull();
    expect(result.current.stateOf('download:a')).toBe('none');
  });

  it('selects the row clicked alone, and anchors there', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.click('download:a', { ctrl: false, shift: false });
    });
    act(() => {
      result.current.click('download:b', { ctrl: false, shift: false });
    });

    expect(selected()).toEqual(['download:b']);
    expect(result.current.anchor).toBe('download:b');
    expect(result.current.stateOf('download:b')).toBe('all');
  });

  it('adds a row with Ctrl, takes it away again, and anchors there', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.click('download:a', { ctrl: false, shift: false });
    });
    act(() => {
      result.current.click('download:c', { ctrl: true, shift: false });
    });
    expect(selected()).toEqual(['download:a', 'download:c']);
    expect(result.current.anchor).toBe('download:c');

    act(() => {
      result.current.click('download:a', { ctrl: true, shift: false });
    });
    expect(selected()).toEqual(['download:c']);
  });

  it('selects the range from the anchor with Shift, keeping the anchor, and adds it with Ctrl too', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.click('download:c', { ctrl: false, shift: false });
    });
    act(() => {
      result.current.click('group:g', { ctrl: false, shift: true });
    });
    expect(selected()).toEqual(['download:b', 'download:c', 'download:f1', 'download:f2']);
    expect(result.current.anchor).toBe('download:c');

    act(() => {
      result.current.click('download:a', { ctrl: false, shift: false });
    });
    act(() => {
      result.current.click('download:b', { ctrl: true, shift: true });
    });
    expect(selected()).toEqual(['download:a', 'download:b', 'download:f1', 'download:f2']);
  });

  it('toggles a row by its tile with no key, and a group as all its files', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.click('download:a', { ctrl: false, shift: false });
    });
    act(() => {
      result.current.tile('group:g');
    });
    expect(selected()).toEqual(['download:a', 'download:f1', 'download:f2']);
    expect(result.current.stateOf('group:g')).toBe('all');

    act(() => {
      result.current.toggle('group:g');
    });
    expect(selected()).toEqual(['download:a']);
  });

  it('extends from the anchor, or with none from the row the key left, anchoring there', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.extend('download:a', 'download:b');
    });
    expect(selected()).toEqual(['download:a', 'download:b', 'download:f1', 'download:f2']);
    expect(result.current.anchor).toBe('download:a');

    act(() => {
      result.current.extend('download:b', 'download:c');
    });
    expect(selected()).toEqual([
      'download:a',
      'download:b',
      'download:c',
      'download:f1',
      'download:f2',
    ]);
    expect(result.current.anchor).toBe('download:a');
  });

  it('drags the range from where the drag began onto what was selected before it, keeping the anchor', () => {
    const { result, selected, onGesture } = selecting();
    act(() => {
      result.current.click('download:c', { ctrl: false, shift: false });
    });
    const before = result.current.selected;
    act(() => {
      result.current.click('download:a', { ctrl: true, shift: false });
    });

    act(() => {
      result.current.drag('download:a', 'download:b', before);
    });
    expect(selected()).toEqual([
      'download:a',
      'download:b',
      'download:c',
      'download:f1',
      'download:f2',
    ]);

    act(() => {
      result.current.drag('download:a', 'download:a', new Set());
    });
    expect(selected()).toEqual(['download:a']);
    expect(result.current.anchor).toBe('download:a');
    expect(onGesture.mock.calls.slice(-2)).toEqual([[5], [1]]);
  });

  it('selects every row shown, and none', () => {
    const { result, selected } = selecting();

    act(() => {
      result.current.all();
    });
    expect(selected()).toEqual([
      'download:a',
      'download:b',
      'download:c',
      'download:f1',
      'download:f2',
    ]);

    act(() => {
      result.current.none();
    });
    expect(selected()).toEqual([]);
  });

  it('tells the count after each gesture of the person', () => {
    const { result, onGesture } = selecting();

    act(() => {
      result.current.all();
    });
    act(() => {
      result.current.click('download:a', { ctrl: true, shift: false });
    });
    act(() => {
      result.current.none();
    });

    expect(onGesture.mock.calls).toEqual([[5], [4], [0]]);
  });

  it('tells nothing at none while nothing is selected: a press on the empty area changed nothing', () => {
    const { result, onGesture } = selecting();

    act(() => {
      result.current.none();
    });

    expect(onGesture).not.toHaveBeenCalled();
  });

  describe('as the rows shown change', () => {
    it('lets go of a row that left the list or the filter, telling nothing', () => {
      const { result, rerender, onGesture, selected } = selecting();
      act(() => {
        result.current.all();
      });
      onGesture.mockClear();

      rerender({ shown: rowsOf([plain('a'), group('g', 'f1', 'f2')]) });

      expect(selected()).toEqual(['download:a', 'download:f1', 'download:f2']);
      expect(onGesture).not.toHaveBeenCalled();
    });

    it('keeps a selected file of a group that closed', () => {
      const open = rowsOf([plain('a'), group('g', 'f1', 'f2')], ['g']);
      const { result, rerender, selected } = selecting(open);
      act(() => {
        result.current.click('download:f2', { ctrl: false, shift: false });
      });

      rerender({ shown: rowsOf([plain('a'), group('g', 'f1', 'f2')]) });

      expect(selected()).toEqual(['download:f2']);
      expect(result.current.stateOf('group:g')).toBe('some');
    });

    it('forgets an anchor whose row left', () => {
      const { result, rerender } = selecting();
      act(() => {
        result.current.click('download:c', { ctrl: false, shift: false });
      });

      rerender({ shown: rowsOf([plain('a'), plain('b')]) });

      expect(result.current.anchor).toBeNull();
    });
  });
});
