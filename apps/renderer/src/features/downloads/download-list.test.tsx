import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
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

  describe('with a group of files (#214)', () => {
    const course: Group = { id: 'g1', name: 'Python course' };
    const files = [
      aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
    ];

    it('draws it as one row named after it, collapsed, beside a plain row', () => {
      render(listOf([...files, aDownload({ id: 'p1', fileName: 'report.pdf' })], [course]));

      const rows = screen.getAllByRole('listitem');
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
  });
});
