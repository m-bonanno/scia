import { FileKind } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { emptyState } from './empty-state.ts';
import { Filter } from './filters.ts';

const none = { text: '', kind: null, otherTab: null, takesMagnets: false };

describe('the empty list', () => {
  it('says what is missing and what to do, with nothing narrowing it', () => {
    expect(emptyState({ filter: Filter.All, ...none })).toEqual({
      title: 'No downloads',
      hint: 'Paste a link above, or press Ctrl+V anywhere in the window.',
      action: null,
    });
    expect(emptyState({ filter: Filter.Active, ...none }).title).toBe('Nothing in progress');
    expect(emptyState({ filter: Filter.Completed, ...none }).title).toBe('No completed downloads');
  });

  it('names magnets while the field above it takes them (#907)', () => {
    expect(emptyState({ filter: Filter.All, ...none, takesMagnets: true }).hint).toBe(
      'Paste a link or a magnet above, or press Ctrl+V anywhere in the window.',
    );
  });

  describe('under a search (#489)', () => {
    it('quotes the search under each tab, says what is searched, and offers to clear it', () => {
      const search = { ...none, text: 'zzz' };
      expect(emptyState({ filter: Filter.All, ...search })).toEqual({
        title: 'No downloads match “zzz”',
        hint: 'Names and sites are searched, not whole links.',
        action: 'clear-search',
      });
      expect(emptyState({ filter: Filter.Active, ...search }).title).toBe(
        'Nothing in progress matches “zzz”',
      );
      expect(emptyState({ filter: Filter.Completed, ...search }).title).toBe(
        'No completed downloads match “zzz”',
      );
    });

    it('says the kind it shows', () => {
      expect(
        emptyState({ filter: Filter.All, ...none, text: 'cat', kind: FileKind.Video }).hint,
      ).toBe('Showing Video only.');
    });

    it('says what the other tab holds of it, before the kind', () => {
      const under = (filter: Filter, tab: Filter, count: number, kind: FileKind | null = null) =>
        emptyState({ ...none, filter, text: 'cat', kind, otherTab: { tab, count } }).hint;
      expect(under(Filter.Active, Filter.Completed, 3)).toBe('3 completed downloads match.');
      expect(under(Filter.Active, Filter.Completed, 1)).toBe('1 completed download matches.');
      expect(under(Filter.Completed, Filter.Active, 2)).toBe('2 downloads in progress match.');
      expect(under(Filter.Completed, Filter.Active, 1)).toBe('1 download in progress matches.');
      expect(under(Filter.Active, Filter.All, 1)).toBe('1 ready download matches.');
      expect(under(Filter.Completed, Filter.All, 2)).toBe('2 ready downloads match.');
      expect(under(Filter.Active, Filter.Completed, 3, FileKind.Audio)).toBe(
        '3 completed downloads match. Showing Audio only.',
      );
    });
  });

  it('under a kind alone, names it and the tab, and offers every kind again (#536)', () => {
    const under = (filter: Filter, kind: FileKind) => emptyState({ filter, ...none, kind });
    expect(under(Filter.All, FileKind.Image)).toEqual({
      title: 'No images',
      hint: null,
      action: 'all-kinds',
    });
    expect(under(Filter.Completed, FileKind.Video).title).toBe('No completed videos');
    expect(under(Filter.Active, FileKind.Audio).title).toBe('No audio files in progress');
    expect(under(Filter.Completed, FileKind.Other).title).toBe('No completed other files');
  });

  it('says where the ready rows are, with nothing in progress', () => {
    const under = (filter: Filter) =>
      emptyState({ ...none, filter, otherTab: { tab: Filter.All, count: 2 } });
    expect(under(Filter.Active)).toEqual({
      title: 'Nothing in progress',
      hint: '2 ready downloads under “All”.',
      action: null,
    });
    expect(under(Filter.Completed).hint).toBe('Downloads show up here once they complete.');
  });

  it('under a kind alone, says how many rows the other tab holds, a group being one whatever its files (#536)', () => {
    const hint = (filter: Filter, tab: Filter, count: number) =>
      emptyState({ ...none, filter, kind: FileKind.Video, otherTab: { tab, count } }).hint;
    expect(hint(Filter.Completed, Filter.Active, 2)).toBe('2 downloads in progress.');
    expect(hint(Filter.Active, Filter.Completed, 1)).toBe('1 completed download.');
    expect(hint(Filter.Active, Filter.All, 2)).toBe('2 ready downloads.');
  });
});
