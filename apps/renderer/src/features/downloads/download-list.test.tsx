import type { Bundle, Download, Group, Magnet } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DownloadList } from './download-list.tsx';
import type { RowActions } from './download-row.tsx';
import { Filter } from './filters.ts';
import { entriesOf } from './list-entries.ts';
import { aDownload } from '@/test/a-download.ts';

const finished = (id: string) =>
  aDownload({ id, fileName: `${id}.pdf`, status: DownloadStatus.Completed });

const rowActions = (): RowActions => ({
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  remove: vi.fn(),
  reveal: undefined,
  open: undefined,
});

function listOf(
  downloads: readonly Download[],
  groups: readonly Group[],
  props: Partial<ComponentProps<typeof DownloadList>> = {},
) {
  return (
    <DownloadList
      entries={entriesOf(downloads, groups)}
      filter={Filter.All}
      actions={rowActions()}
      groupActions={{
        pause: vi.fn(),
        resume: vi.fn(),
        retry: vi.fn(),
        remove: vi.fn(),
        openFolder: undefined,
      }}
      expanded={new Set()}
      onToggle={vi.fn()}
      magnets={[]}
      magnetActions={{ retry: vi.fn(), remove: vi.fn() }}
      bundles={[]}
      bundleActions={{ start: vi.fn(), retry: vi.fn(), remove: vi.fn() }}
      {...props}
    />
  );
}

describe('DownloadList', () => {
  it('takes one finished row at each quick press on the same spot, as the rows slide under it', () => {
    const remove = vi.fn();
    const actions: RowActions = { ...rowActions(), remove };
    const list = (ids: string[]) =>
      listOf(ids.map(finished), [], { filter: Filter.Completed, actions });
    const topCross = () => screen.getAllByRole('button', { name: 'Remove from list' })[0]!;
    const { rerender } = render(list(['one', 'two', 'three']));

    // The pointer does not move: each press says it is one more of the same burst, and lands
    // on the cross of the row that came up.
    fireEvent.click(topCross(), { detail: 1 });
    rerender(list(['two', 'three']));
    fireEvent.click(topCross(), { detail: 2 });
    rerender(list(['three']));
    fireEvent.click(topCross(), { detail: 3 });

    expect(remove.mock.calls).toEqual([['one'], ['two'], ['three']]);
  });

  describe('as one tree grid, one Tab stop (#442)', () => {
    const between = (ids: string[]) => (
      <>
        <button type="button">Before</button>
        {listOf(ids.map(finished), [])}
        <button type="button">After</button>
      </>
    );
    const rowNamed = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) });

    it('is a tree grid named Downloads', () => {
      render(between(['one', 'two', 'three']));

      expect(screen.getByRole('treegrid', { name: 'Downloads' })).toBeInTheDocument();
    });

    it('takes one Tab, on its first row', async () => {
      render(between(['one', 'two', 'three']));
      screen.getByRole('button', { name: 'Before' }).focus();

      await userEvent.tab();
      expect(rowNamed('one')).toHaveFocus();
      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    });

    it('comes back with Shift+Tab to the row last focused', async () => {
      render(between(['one', 'two', 'three']));
      act(() => {
        rowNamed('two').focus();
      });

      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(rowNamed('two')).toHaveFocus();
    });

    it('is left by Shift+Tab from a control of a row, not landing on that row', async () => {
      render(between(['one', 'two', 'three']));
      act(() => {
        within(rowNamed('two')).getByRole('button', { name: 'Remove from list' }).focus();
      });

      await userEvent.tab({ shift: true });
      expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
    });

    it('gives the Tab stop to its first row when the row that held it left', async () => {
      const { rerender } = render(between(['one', 'two', 'three']));
      act(() => {
        rowNamed('two').focus();
      });
      await userEvent.tab();

      rerender(between(['one', 'three']));
      await userEvent.tab({ shift: true });
      expect(rowNamed('one')).toHaveFocus();
    });

    it('keeps a Tab stop when the row whose control held the focus left', async () => {
      const { rerender } = render(between(['one', 'two', 'three']));
      act(() => {
        within(rowNamed('two')).getByRole('button', { name: 'Remove from list' }).focus();
      });

      rerender(between(['one', 'three']));
      screen.getByRole('button', { name: 'Before' }).focus();
      await userEvent.tab();
      expect(rowNamed('one')).toHaveFocus();
    });
  });

  describe('with a group of files (#214)', () => {
    const course: Group = { id: 'g1', name: 'Python course' };
    const files = [
      aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
    ];

    it('draws it as one row named after it, collapsed, beside a plain row', () => {
      render(listOf([...files, aDownload({ id: 'p1', fileName: 'report.pdf' })], [course]));

      const rows = screen.getAllByRole('row');
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByTitle('Python course')).toBeInTheDocument();
      expect(within(rows[0]!).getByRole('button', { name: 'Files' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(screen.queryByTitle('one.mp4')).not.toBeInTheDocument();
      expect(within(rows[1]!).getByTitle('report.pdf')).toBeInTheDocument();
    });

    it('draws the files of a group it is told is open, and asks to toggle it by its id', async () => {
      const onToggle = vi.fn();
      render(listOf(files, [course], { expanded: new Set(['g1']), onToggle }));

      expect(screen.getByTitle('one.mp4')).toBeInTheDocument();
      expect(screen.getByTitle('two.mp4')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Files' }));

      expect(onToggle).toHaveBeenCalledExactlyOnceWith('g1');
    });

    it('counts the links, the magnets and the entries together, and the files within their group', () => {
      const magnet: Magnet = {
        id: 'm1',
        name: 'Holiday films',
        status: 'fetching',
        totalBytes: 400,
        downloadedBytes: 100,
        bytesPerSecond: 0,
        failure: null,
        createdAt: '2026-11-21T12:00:00.000Z',
      };
      const bundle: Bundle = {
        id: 'b1',
        name: 'Concert',
        status: 'opening',
        failure: null,
        files: [],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      };
      render(
        listOf([...files, aDownload({ id: 'p1', fileName: 'report.pdf' })], [course], {
          expanded: new Set(['g1']),
          magnets: [magnet],
          bundles: [bundle],
        }),
      );

      const rows = screen.getAllByRole('row');
      expect(
        rows.map((row) =>
          [
            row.dataset.row,
            row.getAttribute('aria-level'),
            row.getAttribute('aria-posinset'),
            row.getAttribute('aria-setsize'),
          ].join(' '),
        ),
      ).toEqual([
        'bundle:b1 1 1 4',
        'magnet:m1 1 2 4',
        'group:g1 1 3 4',
        'download:f1 2 1 2',
        'download:f2 2 2 2',
        'download:p1 1 4 4',
      ]);
    });
  });
});
