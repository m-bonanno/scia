import type { Bundle, Download, Group, Magnet } from '@scia/contracts';
import { DownloadStatus, FileKind } from '@scia/core';
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadList } from './download-list.tsx';
import type { RowActions } from './download-row.tsx';
import { Filter } from './filters.ts';
import { entriesOf } from './list-entries.ts';
import { shownRows } from './selection.ts';
import { type Selection, useSelection } from './use-selection.ts';
import { aDownload } from '@/test/a-download.ts';

const finished = (id: string) =>
  aDownload({ id, fileName: `${id}.pdf`, status: DownloadStatus.Completed });

const rowActions = (): RowActions => ({
  start: vi.fn(),
  startNow: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  remove: vi.fn(),
  trash: vi.fn(),
  reveal: undefined,
  open: undefined,
  chooseFolder: undefined,
  limitSpeed: vi.fn(),
  reportProblem: vi.fn(),
});

// A selection that stays as given: what is drawn of it, no gesture.
const still = (selected: ReadonlySet<string>): Selection => ({
  selected,
  anchor: null,
  stateOf: () => 'none',
  click: vi.fn(),
  tile: vi.fn(),
  toggle: vi.fn(),
  extend: vi.fn(),
  drag: vi.fn(),
  all: vi.fn(),
  only: vi.fn(),
  none: vi.fn(),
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
        trash: vi.fn(),
        openFolder: undefined,
      }}
      expanded={new Set()}
      onToggle={vi.fn()}
      magnets={[]}
      magnetActions={{ retry: vi.fn(), remove: vi.fn() }}
      bundles={[]}
      bundleActions={{ start: vi.fn(), retry: vi.fn(), remove: vi.fn() }}
      onEmptied={vi.fn()}
      onAskRemove={vi.fn()}
      onCopied={vi.fn()}
      selection={still(new Set())}
      scroller={{ current: null }}
      narrowed={{ text: '', kind: null, otherTab: null }}
      takesMagnets={false}
      onClearSearch={vi.fn()}
      onShowAllKinds={vi.fn()}
      {...props}
    />
  );
}

const doNothing = (): void => undefined;

describe("a row's arrival (#537)", () => {
  const one = aDownload({ id: 'a1', fileName: 'one.zip' });
  const two = aDownload({ id: 'a2', fileName: 'two.zip' });
  const three = aDownload({ id: 'a3', fileName: 'three.zip' });
  const arriving = () =>
    [...document.querySelectorAll<HTMLElement>('.arrives')].map((row) => row.dataset.row);

  it('is played by a row new to the list, not by one another filter, search or kind shows again', () => {
    const { rerender } = render(listOf([one], []));
    expect(arriving()).toEqual(['download:a1']);

    rerender(listOf([two], [], { filter: Filter.Completed }));
    // First drawn here: it was in no list before.
    expect(arriving()).toEqual(['download:a2']);
    rerender(listOf([two, three], [], { filter: Filter.Completed }));
    expect(arriving()).toEqual(['download:a2', 'download:a3']);

    rerender(listOf([one], [], { narrowed: { text: 'one', kind: null, otherTab: null } }));
    expect(arriving()).toEqual([]);
    rerender(listOf([two], [], { narrowed: { text: '', kind: FileKind.Archive, otherTab: null } }));
    expect(arriving()).toEqual([]);
    rerender(listOf([three], [], { site: 'reddit' }));
    expect(arriving()).toEqual([]);
    rerender(listOf([one, two], []));
    expect(arriving()).toEqual([]);
  });

  it('is played by a link pasted under a filter or a search, drawn as both are cleared', () => {
    const { rerender } = render(
      listOf([one], [], { narrowed: { text: 'one', kind: null, otherTab: null } }),
    );
    rerender(listOf([], [], { filter: Filter.Completed }));
    rerender(listOf([one, two], []));
    expect(arriving()).toEqual(['download:a2']);
  });
});

describe('the empty list under a search or a kind (#489)', () => {
  it('quotes the search, says what is searched, and offers "Clear search"', async () => {
    const onClearSearch = vi.fn();
    render(
      listOf([], [], { narrowed: { text: 'zzz', kind: null, otherTab: null }, onClearSearch }),
    );
    expect(screen.getByText('No downloads match “zzz”')).toBeVisible();
    expect(screen.getByText('Names and sites are searched, not whole links.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClearSearch).toHaveBeenCalledOnce();
  });

  it('offers "Show all kinds" under a kind alone', async () => {
    const onShowAllKinds = vi.fn();
    render(
      listOf([], [], {
        narrowed: { text: '', kind: FileKind.Image, otherTab: null },
        onShowAllKinds,
      }),
    );
    expect(screen.getByText('No images')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Show all kinds' }));
    expect(onShowAllKinds).toHaveBeenCalledOnce();
  });

  it('offers nothing to press with nothing narrowing it', () => {
    render(listOf([], []));
    expect(screen.getByText('No downloads')).toBeVisible();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a group narrowed by a search (#489)', () => {
  it('counts the places of its files among the files it shows', () => {
    const course = { id: 'g1', name: 'Course' };
    const files = ['f1', 'f2', 'f3'].map((id) => aDownload({ id, group: 'g1' }));
    const [group] = entriesOf(files, [course]);
    if (group?.kind !== 'group') throw new Error('no group');
    render(
      listOf([], [], {
        entries: [{ ...group, shown: [files[0], files[2]].filter((file) => file !== undefined) }],
        expanded: new Set(['g1']),
      }),
    );

    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) =>
          [
            row.dataset.row,
            row.getAttribute('aria-posinset'),
            row.getAttribute('aria-setsize'),
          ].join(' '),
        ),
    ).toEqual(['download:f1 1 2', 'download:f3 2 2']);
  });
});

function Selecting({
  downloads,
  groups = [],
  props = {},
}: {
  readonly downloads: readonly Download[];
  readonly groups?: readonly Group[];
  readonly props?: Partial<ComponentProps<typeof DownloadList>>;
}): ReactNode {
  const selection = useSelection(
    shownRows({
      bundles: props.bundles ?? [],
      magnets: props.magnets ?? [],
      entries: entriesOf(downloads, groups),
      expanded: props.expanded ?? new Set(),
      filter: props.filter ?? Filter.All,
    }),
    doNothing,
  );
  return listOf(downloads, groups, { ...props, selection });
}

const rowOf = (key: string) => {
  const row = document.querySelector<HTMLElement>(`[data-row="${key}"]`);
  if (row === null) throw new Error(`no row ${key}`);
  return row;
};
const selectedRows = () =>
  [...document.querySelectorAll<HTMLElement>('[aria-selected="true"]')].map(
    (row) => row.dataset.row,
  );

describe('DownloadList', () => {
  it('draws the first rows of a long list as the page opens, and the rest right after (#560)', async () => {
    const list = () =>
      listOf(
        Array.from({ length: 60 }, (_, n) => finished(`file-${String(n)}`)),
        [],
        { filter: Filter.All },
      );

    const { container, rerender } = render(list());
    rerender(list());
    expect(screen.getAllByRole('row')).toHaveLength(40);
    await waitFor(() => {
      expect(screen.getAllByRole('row')).toHaveLength(60);
    });
    expect(container.querySelectorAll('.arrives')).toHaveLength(40);
  });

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

    it('comes back with Shift+Tab to the row whose control the focus left the list from', async () => {
      render(between(['one', 'two', 'three']));
      act(() => {
        within(rowNamed('two')).getByRole('button', { name: 'Remove from list' }).focus();
      });

      await userEvent.tab();
      expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
      await userEvent.tab({ shift: true });
      expect(rowNamed('two')).toHaveFocus();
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

    // The list emptied under a focused control, which blurs nothing, and filled again.
    it('keeps a Tab stop when the row whose control held the focus left the list empty', async () => {
      const { rerender } = render(between(['one']));
      act(() => {
        within(rowNamed('one')).getByRole('button', { name: 'Remove from list' }).focus();
      });

      rerender(between([]));
      rerender(between(['two']));
      screen.getByRole('button', { name: 'Before' }).focus();
      await userEvent.tab();
      expect(rowNamed('two')).toHaveFocus();
    });
  });

  describe('walked with the keys (#442)', () => {
    const rowNamed = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) });
    const course: Group = { id: 'g1', name: 'Python course' };
    const lesson = (id: string) =>
      aDownload({ id, fileName: `${id}.mp4`, group: 'g1', status: DownloadStatus.Completed });

    // The list as the page holds it: a group opens and closes as the list asks.
    function Opening(props: Partial<ComponentProps<typeof DownloadList>>): ReactNode {
      const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
      return listOf([lesson('one'), lesson('two'), finished('report')], [course], {
        expanded,
        onToggle: (id) => {
          setExpanded((before) => {
            const after = new Set(before);
            if (!after.delete(id)) after.add(id);
            return after;
          });
        },
        ...props,
      });
    }

    it('moves the focus row to row at ↓, ↑, Home and End, and does nothing else', async () => {
      const actions = rowActions();
      render(listOf(['one', 'two', 'three'].map(finished), [], { actions }));
      act(() => {
        rowNamed('one').focus();
      });

      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('two')).toHaveFocus();
      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      expect(rowNamed('three')).toHaveFocus();
      await userEvent.keyboard('{ArrowUp}');
      expect(rowNamed('two')).toHaveFocus();
      await userEvent.keyboard('{Home}');
      expect(rowNamed('one')).toHaveFocus();
      await userEvent.keyboard('{ArrowUp}');
      expect(rowNamed('one')).toHaveFocus();
      await userEvent.keyboard('{End}');
      expect(rowNamed('three')).toHaveFocus();

      expect(
        Object.values(actions).filter(
          (action) => vi.isMockFunction(action) && action.mock.calls.length > 0,
        ),
      ).toEqual([]);
    });

    // Rows of 74 px, 8 px apart, in an area that shows 240: the third row fits with the first.
    it('moves the focus a page of rows at Page Down and Page Up, from a control too, and brings the row into sight', () => {
      const ids = ['one', 'two', 'three', 'four', 'five', 'six'];
      const { container } = render(
        <div style={{ overflowY: 'scroll' }}>{listOf(ids.map(finished), [])}</div>,
      );
      Object.defineProperty(container.firstElementChild, 'clientHeight', { value: 240 });
      ids.forEach((id, at) => {
        vi.spyOn(rowNamed(id), 'getBoundingClientRect').mockReturnValue(
          new DOMRect(0, at * 82, 600, 74),
        );
      });
      const shown = vi.spyOn(Element.prototype, 'scrollIntoView');
      act(() => {
        rowNamed('one').focus();
      });

      const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
      // The key itself scrolls nothing: the row reached does.
      expect(press('PageDown')).toBe(false);
      expect(rowNamed('three')).toHaveFocus();
      expect(shown.mock.contexts).toEqual([rowNamed('three')]);
      act(() => {
        within(rowNamed('three')).getByRole('button', { name: 'Remove from list' }).focus();
      });
      press('PageDown');
      expect(rowNamed('five')).toHaveFocus();
      press('PageDown');
      expect(rowNamed('six')).toHaveFocus();
      expect(press('PageDown')).toBe(false);
      expect(rowNamed('six')).toHaveFocus();
      press('PageUp');
      expect(rowNamed('four')).toHaveFocus();
      shown.mockRestore();
    });

    it('goes into a row at →, control to control, and back to the row at ←', async () => {
      render(
        listOf(['one', 'two'].map(finished), [], {
          actions: { ...rowActions(), open: vi.fn(), reveal: vi.fn() },
        }),
      );
      const row = rowNamed('one');
      const control = (name: string) => within(row).getByRole('button', { name });
      act(() => {
        row.focus();
      });

      await userEvent.keyboard('{ArrowRight}');
      expect(control('Open')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      expect(control('Show in folder')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      expect(control('Move to trash')).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}{ArrowRight}');
      expect(control('Remove from list')).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(control('Move to trash')).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
      expect(row).toHaveFocus();
    });

    it('goes from a control to the row before or after at ↑ and ↓', async () => {
      render(listOf(['one', 'two', 'three'].map(finished), []));
      act(() => {
        within(rowNamed('two')).getByRole('button', { name: 'Remove from list' }).focus();
      });

      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('three')).toHaveFocus();
      act(() => {
        within(rowNamed('two')).getByRole('button', { name: 'Remove from list' }).focus();
      });
      await userEvent.keyboard('{ArrowUp}');
      expect(rowNamed('one')).toHaveFocus();
    });

    // Shift+↑/↓ extend the selection (#411).
    it.each(['ctrlKey', 'altKey', 'metaKey'])(
      'leaves the focus where it is at an arrow pressed with %s',
      (modifier) => {
        render(listOf(['one', 'two'].map(finished), []));
        act(() => {
          rowNamed('one').focus();
        });

        const walked = fireEvent.keyDown(rowNamed('one'), { key: 'ArrowDown', [modifier]: true });

        expect(rowNamed('one')).toHaveFocus();
        expect(walked).toBe(true);
      },
    );

    // Shift goes with ↑ and ↓ alone.
    it.each(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])(
      'leaves the focus where it is at %s pressed with Shift',
      (key) => {
        render(listOf(['one', 'two', 'three'].map(finished), []));
        act(() => {
          rowNamed('two').focus();
        });

        const walked = fireEvent.keyDown(rowNamed('two'), { key, shiftKey: true });

        expect(rowNamed('two')).toHaveFocus();
        expect(walked).toBe(true);
      },
    );

    it('scrolls nothing at ↓ on the last row and ↑ on the first', () => {
      render(listOf(['one', 'two'].map(finished), []));
      act(() => {
        rowNamed('two').focus();
      });

      expect(fireEvent.keyDown(rowNamed('two'), { key: 'ArrowDown' })).toBe(false);
      act(() => {
        rowNamed('one').focus();
      });
      expect(fireEvent.keyDown(rowNamed('one'), { key: 'ArrowUp' })).toBe(false);
      expect(rowNamed('one')).toHaveFocus();
    });

    it("goes to the first and to the last of a row's controls at Home and End on one", async () => {
      render(
        listOf(['one', 'two'].map(finished), [], {
          actions: { ...rowActions(), open: vi.fn(), reveal: vi.fn() },
        }),
      );
      const control = (name: string) => within(rowNamed('two')).getByRole('button', { name });
      act(() => {
        control('Show in folder').focus();
      });

      await userEvent.keyboard('{Home}');
      expect(control('Open')).toHaveFocus();
      await userEvent.keyboard('{End}');
      expect(control('Remove from list')).toHaveFocus();
    });

    it('presses a control once at Enter held on it', async () => {
      const reveal = vi.fn();
      render(listOf(['one'].map(finished), [], { actions: { ...rowActions(), reveal } }));
      act(() => {
        within(rowNamed('one')).getByRole('button', { name: 'Show in folder' }).focus();
      });

      await userEvent.keyboard('{Enter>5/}');

      expect(reveal).toHaveBeenCalledExactlyOnceWith('one');
    });

    it('opens a group at →, goes into "Files" at →, down to its files at ↓, back at ←, and closes it at ←', async () => {
      render(<Opening />);
      const group = () => rowNamed('Python course');
      act(() => {
        group().focus();
      });

      await userEvent.keyboard('{ArrowRight}');
      expect(group()).toHaveAttribute('aria-expanded', 'true');
      expect(group()).toHaveFocus();
      await userEvent.keyboard('{ArrowRight}');
      expect(within(group()).getByRole('button', { name: 'Files' })).toHaveFocus();
      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('one.mp4')).toHaveFocus();
      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('two.mp4')).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(group()).toHaveFocus();
      await userEvent.keyboard('{ArrowLeft}');
      expect(group()).toHaveAttribute('aria-expanded', 'false');
      expect(group()).toHaveFocus();
      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('report')).toHaveFocus();
    });

    it("walks from an open group's row at ↓, ↑, Home and End, the group staying open", async () => {
      render(<Opening />);
      const group = () => rowNamed('Python course');
      act(() => {
        group().focus();
      });
      await userEvent.keyboard('{ArrowRight}');
      expect(group()).toHaveAttribute('aria-expanded', 'true');

      await userEvent.keyboard('{ArrowDown}');
      expect(rowNamed('one.mp4')).toHaveFocus();
      expect(group()).toHaveAttribute('aria-expanded', 'true');
      await userEvent.keyboard('{ArrowUp}{ArrowUp}');
      expect(group()).toHaveFocus();
      expect(group()).toHaveAttribute('aria-expanded', 'true');
      await userEvent.keyboard('{Home}');
      expect(group()).toHaveFocus();
      expect(group()).toHaveAttribute('aria-expanded', 'true');
      await userEvent.keyboard('{End}');
      expect(rowNamed('report')).toHaveFocus();
      expect(group()).toHaveAttribute('aria-expanded', 'true');
    });

    it('opens and closes a group at Enter on its row', async () => {
      render(<Opening />);
      act(() => {
        rowNamed('Python course').focus();
      });

      await userEvent.keyboard('{Enter}');
      expect(rowNamed('Python course')).toHaveAttribute('aria-expanded', 'true');
      await userEvent.keyboard('{Enter}');
      expect(rowNamed('Python course')).toHaveAttribute('aria-expanded', 'false');
    });

    describe('with a link whose files wait for a choice', () => {
      const bundle: Bundle = {
        id: 'b1',
        name: 'Holiday films',
        status: 'choosing',
        failure: null,
        files: [
          { name: 'Day 1.mkv', size: 1024 },
          { name: 'Day 2.mkv', size: 2048 },
        ],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      };
      beforeEach(() => {
        Element.prototype.scrollIntoView = vi.fn();
      });
      afterEach(() => {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      });

      it('reaches its boxes at →, walks them at ↓, ticks at Space, goes on to its Download, and leaves the list at Tab', async () => {
        render(
          <>
            {listOf([finished('report')], [], { bundles: [bundle] })}
            <button type="button">After</button>
          </>,
        );
        const row = rowNamed('Holiday films');
        act(() => {
          row.focus();
        });

        await userEvent.keyboard('{ArrowRight}');
        expect(within(row).getByRole('button', { name: 'Remove' })).toHaveFocus();
        await userEvent.keyboard('{ArrowRight}');
        expect(within(row).getByRole('checkbox', { name: 'All files' })).toHaveFocus();
        await userEvent.keyboard('{ArrowDown}{ArrowDown}');
        const last = within(row).getByRole('checkbox', { name: /^Day 2\.mkv/ });
        expect(last).toHaveFocus();
        // Nothing is laid out here: every box fits in a page.
        await userEvent.keyboard('{Shift>}{PageUp}{/Shift}');
        expect(last).toHaveFocus();
        await userEvent.keyboard('{PageUp}{PageUp}');
        expect(within(row).getByRole('checkbox', { name: 'All files' })).toHaveFocus();
        await userEvent.keyboard('{PageDown}{PageDown}');
        expect(last).toHaveFocus();
        await userEvent.keyboard(' ');
        expect(last).not.toBeChecked();
        await userEvent.keyboard('{ArrowRight}');
        expect(within(row).getByRole('button', { name: 'Download 1 file' })).toHaveFocus();
        await userEvent.tab();
        expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
      });
    });
  });

  describe('when a row leaves under the focus (#335)', () => {
    const rowNamed = (name: string) => screen.getByRole('row', { name: new RegExp(`^${name}`) });
    const crossOf = (name: string) =>
      within(rowNamed(name)).getByRole('button', { name: 'Remove from list' });
    const course: Group = { id: 'g1', name: 'Python course' };
    const lesson = (id: string) =>
      aDownload({ id, fileName: `${id}.mp4`, group: 'g1', status: DownloadStatus.Completed });
    const list = (ids: string[], onEmptied = vi.fn()) =>
      listOf(ids.map(finished), [], { onEmptied });

    it('hands it to the row now in its place when a row leaves by its × on the keyboard', async () => {
      const { rerender } = render(list(['one', 'two', 'three']));
      act(() => {
        crossOf('two').focus();
      });

      await userEvent.keyboard('{Enter}');
      rerender(list(['one', 'three']));

      expect(rowNamed('three')).toHaveFocus();
    });

    it('hands it to the row before when the last row leaves', () => {
      const { rerender } = render(list(['one', 'two']));
      act(() => {
        crossOf('two').focus();
      });

      rerender(list(['one']));

      expect(rowNamed('one')).toHaveFocus();
    });

    it('hands it to the row now in its place when a row leaves by itself, the focus on the row', () => {
      const ongoing = (id: string) => aDownload({ id, fileName: `${id}.pdf` });
      const { rerender } = render(
        listOf([ongoing('one'), ongoing('two')], [], { filter: Filter.Active }),
      );
      act(() => {
        rowNamed('one').focus();
      });

      // Its state left "In progress", and so did its row.
      rerender(listOf([ongoing('two')], [], { filter: Filter.Active }));

      expect(rowNamed('two')).toHaveFocus();
    });

    it('hands it to the row now in its place when a magnet or a link leaves, rows drawn before them', () => {
      const magnet = (id: string): Magnet => ({
        id,
        name: `Magnet ${id}`,
        status: 'fetching',
        totalBytes: null,
        downloadedBytes: 0,
        bytesPerSecond: 0,
        failure: null,
        accountMagnet: null,
        createdAt: '2026-11-21T12:00:00.000Z',
      });
      const bundle = (id: string): Bundle => ({
        id,
        name: `Link ${id}`,
        status: 'opening',
        failure: null,
        files: [],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      });
      // Drawn newest first: the last of each list is drawn first.
      const waiting = (bundles: string[], magnets: string[]) =>
        listOf([finished('report')], [], {
          bundles: bundles.map(bundle),
          magnets: magnets.map(magnet),
        });
      const { rerender } = render(waiting(['c', 'b', 'a'], ['r', 'q', 'p']));
      act(() => {
        rowNamed('Magnet q').focus();
      });

      rerender(waiting(['c', 'b', 'a'], ['r', 'p']));
      expect(rowNamed('Magnet r')).toHaveFocus();
      act(() => {
        rowNamed('Link b').focus();
      });
      rerender(waiting(['c', 'a'], ['r', 'p']));
      expect(rowNamed('Link c')).toHaveFocus();
    });

    // The window losing the activation blurs the focused row and leaves it the document's focus.
    it('hands it on as in front when a download or a magnet leaves while the window is in the background', () => {
      const ongoing = (id: string) => aDownload({ id, fileName: `${id}.pdf` });
      const magnet: Magnet = {
        id: 'm',
        name: 'Magnet m',
        status: 'fetching',
        totalBytes: null,
        downloadedBytes: 0,
        bytesPerSecond: 0,
        failure: null,
        accountMagnet: null,
        createdAt: '2026-11-21T12:00:00.000Z',
      };
      const shown = (ids: string[], magnets: Magnet[]) =>
        listOf(ids.map(ongoing), [], { filter: Filter.Active, magnets });
      const { rerender } = render(shown(['one', 'two'], [magnet]));
      act(() => {
        rowNamed('Magnet m').focus();
      });

      fireEvent.blur(rowNamed('Magnet m'));
      rerender(shown(['one', 'two'], []));
      expect(rowNamed('one')).toHaveFocus();
      fireEvent.blur(rowNamed('one'));
      rerender(shown(['two'], []));
      expect(rowNamed('two')).toHaveFocus();
    });

    it('says the list emptied when its only row leaves', () => {
      const onEmptied = vi.fn();
      const { rerender } = render(list(['one'], onEmptied));
      act(() => {
        crossOf('one').focus();
      });

      rerender(list([], onEmptied));

      expect(onEmptied).toHaveBeenCalledOnce();
    });

    it('hands the focus of a file of an open group to the next file, the one before, then the group', () => {
      const open = (ids: string[]) =>
        listOf(ids.map(lesson), [course], { expanded: new Set(['g1']) });
      const { rerender } = render(open(['a', 'b', 'c']));
      act(() => {
        rowNamed('b').focus();
      });

      rerender(open(['a', 'c']));
      expect(rowNamed('c')).toHaveFocus();
      rerender(open(['a']));
      expect(rowNamed('a')).toHaveFocus();
      rerender(
        listOf([lesson('a'), aDownload({ id: 'x', fileName: 'x.mp4', group: 'g1' })], [course], {
          expanded: new Set(['g1']),
        }),
      );
      act(() => {
        rowNamed('a').focus();
      });
      rerender(listOf([aDownload({ id: 'x', fileName: 'x.mp4', group: 'g1' })], [course]));
      expect(screen.getByRole('row', { name: /^Python course/ })).toHaveFocus();
    });

    // The × of a completed row takes it off the list, and the repeats of Enter land on the row
    // now in its place, which opens its file at Enter.
    it('opens nothing on the row the focus is handed to while Enter is held', async () => {
      const open = vi.fn();
      function Clearing(): ReactNode {
        const [ids, setIds] = useState(['one', 'two']);
        return listOf(ids.map(finished), [], {
          actions: {
            ...rowActions(),
            open,
            remove: (id) => {
              setIds((before) => before.filter((kept) => kept !== id));
            },
          },
        });
      }
      render(<Clearing />);
      act(() => {
        crossOf('one').focus();
      });

      await userEvent.keyboard('{Enter>5/}');

      expect(rowNamed('two')).toHaveFocus();
      expect(open).not.toHaveBeenCalled();
    });

    it('keeps a focus that went outside the list meanwhile', async () => {
      const outside = (ids: string[]) => (
        <>
          <button type="button">Field</button>
          {list(ids)}
        </>
      );
      const { rerender } = render(outside(['one', 'two']));
      act(() => {
        crossOf('one').focus();
      });

      await userEvent.keyboard('{Enter}');
      screen.getByRole('button', { name: 'Field' }).focus();
      rerender(outside(['two']));

      expect(screen.getByRole('button', { name: 'Field' })).toHaveFocus();
    });

    it('keeps a focus that something drawn in the same change took', () => {
      const withField = (ids: string[], field: boolean) => (
        <>
          {field && <input aria-label="Field" autoFocus />}
          {list(ids)}
        </>
      );
      const { rerender } = render(withField(['one', 'two'], false));
      act(() => {
        crossOf('one').focus();
      });

      rerender(withField(['two'], true));

      expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus();
    });

    it("keeps a focus on another row's button", () => {
      const { rerender } = render(list(['one', 'two', 'three']));
      act(() => {
        crossOf('three').focus();
      });

      rerender(list(['one', 'three']));

      expect(crossOf('three')).toHaveFocus();
    });

    it('leaves a focus that was on nothing on nothing', () => {
      const onEmptied = vi.fn();
      const { rerender } = render(list(['one', 'two'], onEmptied));

      rerender(list(['two'], onEmptied));
      rerender(list([], onEmptied));

      expect(document.body).toHaveFocus();
      expect(onEmptied).not.toHaveBeenCalled();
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
      expect(within(rows[0]!).getByText('Python course')).toBeInTheDocument();
      expect(within(rows[0]!).getByRole('button', { name: 'Files' })).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      expect(screen.queryByText('one.mp4')).not.toBeInTheDocument();
      expect(within(rows[1]!).getByText('report.pdf')).toBeInTheDocument();
    });

    it('draws the files of a group it is told is open, and asks to toggle it by its id', async () => {
      const onToggle = vi.fn();
      render(listOf(files, [course], { expanded: new Set(['g1']), onToggle }));

      expect(screen.getByText('one.mp4')).toBeInTheDocument();
      expect(screen.getByText('two.mp4')).toBeInTheDocument();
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
        accountMagnet: null,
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
      // A second magnet, the group after a plain row and a plain row after the group: each counted
      // from where it is drawn.
      render(
        listOf(
          [
            aDownload({ id: 'p1', fileName: 'report.pdf' }),
            ...files,
            aDownload({ id: 'p2', fileName: 'notes.txt' }),
          ],
          [course],
          {
            expanded: new Set(['g1']),
            magnets: [magnet, { ...magnet, id: 'm2' }],
            bundles: [bundle],
          },
        ),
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
        'bundle:b1 1 1 6',
        'magnet:m2 1 2 6',
        'magnet:m1 1 3 6',
        'download:p1 1 4 6',
        'group:g1 1 5 6',
        'download:f1 2 1 2',
        'download:f2 2 2 2',
        'download:p2 1 6 6',
      ]);
    });
  });

  describe('drawing what is selected (#411)', () => {
    // ViraUI's levels of a card: the theme's `surface` and `surface-hover`.
    const AT_REST = 'var(--base-1)';
    const LIGHTER = 'var(--base-2)';
    const groundOf = (card: HTMLElement | null) =>
      card?.style.getPropertyValue('--vui-surface-background');
    const course: Group = { id: 'g1', name: 'Python course' };
    const files = [
      aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
    ];
    const plainRows = [aDownload({ id: 'p1', fileName: 'report.pdf' }), finished('p2')];
    const tileOf = (key: string) => rowOf(key).querySelector<HTMLElement>('[data-tile]');

    it('is a tree grid where several rows can be selected', () => {
      render(listOf(plainRows, []));

      expect(screen.getByRole('treegrid', { name: 'Downloads' })).toHaveAttribute(
        'aria-multiselectable',
        'true',
      );
    });

    it('says on every row whether it is selected', () => {
      render(listOf(plainRows, [], { selection: still(new Set(['download:p2'])) }));

      expect(rowOf('download:p1')).toHaveAttribute('aria-selected', 'false');
      expect(rowOf('download:p2')).toHaveAttribute('aria-selected', 'true');
      expect(tileOf('download:p2')?.querySelector('.lucide-check')).not.toBeNull();
    });

    it('draws a selected row on the lighter ground alone, and one at rest on the surface', () => {
      render(listOf(plainRows, [], { selection: still(new Set(['download:p2'])) }));

      expect(groundOf(rowOf('download:p2'))).toBe(LIGHTER);
      expect(groundOf(rowOf('download:p1'))).toBe(AT_REST);
    });

    it('shows the empty box on every tile at rest while anything is selected', () => {
      render(listOf(plainRows, [], { selection: still(new Set(['download:p2'])) }));

      expect(tileOf('download:p1')?.querySelector('svg')).toBeNull();
      expect(tileOf('download:p1')?.querySelector('[data-box]')).not.toBeNull();
    });

    it('draws a group with one of two files selected with a minus, not selected', () => {
      render(listOf(files, [course], { selection: still(new Set(['download:f2'])) }));

      expect(rowOf('group:g1')).toHaveAttribute('aria-selected', 'false');
      expect(tileOf('group:g1')?.querySelector('.lucide-minus')).not.toBeNull();
    });

    it('draws a group whose files are all selected as selected, its card on the lighter ground', () => {
      render(
        listOf(files, [course], { selection: still(new Set(['download:f1', 'download:f2'])) }),
      );

      expect(rowOf('group:g1')).toHaveAttribute('aria-selected', 'true');
      expect(groundOf(rowOf('group:g1').parentElement)).toBe(LIGHTER);
    });

    it('draws a selected file of an open group on a ground of its own, and one at rest on none', () => {
      render(
        listOf(files, [course], {
          expanded: new Set(['g1']),
          selection: still(new Set(['download:f1'])),
        }),
      );

      expect(rowOf('download:f1')).toHaveAttribute('aria-selected', 'true');
      expect(groundOf(rowOf('download:f1'))).toBe(LIGHTER);
      expect(rowOf('download:f2')).toHaveAttribute('aria-selected', 'false');
      expect(rowOf('download:f2')).toHaveAttribute('data-surface-has-color', 'false');
    });

    it('draws a magnet and a link waiting for a choice selected as any row', () => {
      const magnet: Magnet = {
        id: 'm1',
        name: 'Holiday films',
        status: 'fetching',
        totalBytes: null,
        downloadedBytes: 0,
        bytesPerSecond: 0,
        failure: null,
        accountMagnet: null,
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
        listOf([], [], {
          magnets: [magnet],
          bundles: [bundle],
          selection: still(new Set(['magnet:m1', 'bundle:b1'])),
        }),
      );

      for (const key of ['magnet:m1', 'bundle:b1']) {
        expect(rowOf(key)).toHaveAttribute('aria-selected', 'true');
        expect(groundOf(rowOf(key))).toBe(LIGHTER);
        expect(tileOf(key)?.querySelector('.lucide-check')).not.toBeNull();
      }
    });
  });

  describe('selecting with the keyboard (#411)', () => {
    const plainRows = ['one', 'two', 'three', 'four'].map((name, index) =>
      aDownload({ id: `p${String(index + 1)}`, fileName: `${name}.pdf` }),
    );
    const course: Group = { id: 'g1', name: 'Python course' };
    const files = [
      aDownload({ id: 'f1', fileName: 'lesson-one.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'lesson-two.mp4', group: 'g1' }),
    ];
    const rowsInOrder = () =>
      [...document.querySelectorAll<HTMLElement>('[role="row"]')].map((row) => row.dataset.row);
    const focus = (key: string) => {
      act(() => {
        rowOf(key).focus();
      });
    };

    it('toggles the focused row at Space, scrolling nothing', async () => {
      render(<Selecting downloads={plainRows} />);
      const [first] = rowsInOrder();
      focus(first!);

      expect(fireEvent.keyDown(rowOf(first!), { key: ' ' })).toBe(false);
      expect(selectedRows()).toEqual([first]);
      await userEvent.keyboard(' ');
      expect(selectedRows()).toEqual([]);
    });

    it('toggles a group as all its files at Space', async () => {
      render(<Selecting downloads={files} groups={[course]} />);
      focus('group:g1');

      await userEvent.keyboard(' ');

      expect(selectedRows()).toEqual(['group:g1']);
    });

    it('toggles once while Space is held', async () => {
      render(<Selecting downloads={plainRows} />);
      const [first] = rowsInOrder();
      focus(first!);

      await userEvent.keyboard('[Space>4/]');

      expect(selectedRows()).toEqual([first]);
    });

    it("leaves Space to a row's control: a box ticks, a button presses, no row is selected", async () => {
      const bundle: Bundle = {
        id: 'b1',
        name: 'Holiday films',
        status: 'choosing',
        failure: null,
        files: [
          { name: 'Day 1.mkv', size: 1024 },
          { name: 'Day 2.mkv', size: 2048 },
        ],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      };
      const pause = vi.fn();
      const running = aDownload({ id: 'r1', status: DownloadStatus.Downloading });
      render(
        <Selecting
          downloads={[running]}
          props={{ bundles: [bundle], actions: { ...rowActions(), pause } }}
        />,
      );
      const box = within(rowOf('bundle:b1')).getByRole('checkbox', { name: /^Day 1\.mkv/ });
      act(() => {
        box.focus();
      });

      await userEvent.keyboard(' ');
      expect(box).not.toBeChecked();
      act(() => {
        within(rowOf('download:r1')).getByRole('button', { name: 'Pause' }).focus();
      });
      await userEvent.keyboard(' ');

      expect(pause).toHaveBeenCalledWith('r1');
      expect(selectedRows()).toEqual([]);
    });

    it('extends the selection from the focused row at Shift+↓ and back at Shift+↑, the focus following', async () => {
      render(<Selecting downloads={plainRows} />);
      const [first, second, third] = rowsInOrder();
      focus(first!);

      await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
      expect(selectedRows()).toEqual([first, second, third]);
      expect(rowOf(third!)).toHaveFocus();

      await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
      expect(selectedRows()).toEqual([first, second]);
      expect(rowOf(second!)).toHaveFocus();
    });

    it('extends from the anchor a click set, not from where the focus is', async () => {
      render(<Selecting downloads={plainRows} />);
      const [first, second, third, fourth] = rowsInOrder();
      fireEvent.pointerDown(rowOf(second!), { button: 0, buttons: 1 });
      fireEvent.pointerUp(rowOf(second!), { button: 0 });
      focus(third!);

      await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');

      expect(selectedRows()).toEqual([second, third, fourth]);
      expect(selectedRows()).not.toContain(first);
    });

    it('selects every row the filter shows at Ctrl+A and Cmd+A, the waiting ones under "All" only', async () => {
      const magnet: Magnet = {
        id: 'm1',
        name: 'Ubuntu',
        status: 'fetching',
        totalBytes: null,
        downloadedBytes: 0,
        bytesPerSecond: 0,
        failure: null,
        accountMagnet: null,
        createdAt: '2026-11-23T12:00:00.000Z',
      };
      const done = finished('c1');
      const { unmount } = render(
        <Selecting downloads={[done, ...plainRows]} props={{ magnets: [magnet] }} />,
      );
      focus('download:c1');

      expect(fireEvent.keyDown(rowOf('download:c1'), { key: 'a', ctrlKey: true })).toBe(false);
      expect(selectedRows()).toEqual(rowsInOrder());
      expect(selectedRows()).toContain('magnet:m1');
      unmount();

      // The page gives the list the entries its filter shows.
      render(
        <Selecting downloads={[done]} props={{ magnets: [magnet], filter: Filter.Completed }} />,
      );
      focus('download:c1');
      await userEvent.keyboard('{Meta>}a{/Meta}');
      expect(selectedRows()).toEqual(['download:c1']);
    });

    it('selects none at Escape', async () => {
      render(<Selecting downloads={plainRows} />);
      const [first, second] = rowsInOrder();
      fireEvent.pointerDown(rowOf(first!), { button: 0, buttons: 1 });
      fireEvent.pointerDown(rowOf(second!), { button: 0, buttons: 1, ctrlKey: true });
      fireEvent.pointerUp(rowOf(second!), { button: 0 });
      focus(second!);

      await userEvent.keyboard('{Escape}');

      expect(selectedRows()).toEqual([]);
    });

    it('asks to remove what is selected once at Delete, however long it is held, and not with none', async () => {
      const onAskRemove = vi.fn();
      render(<Selecting downloads={plainRows} props={{ onAskRemove }} />);
      const [first] = rowsInOrder();
      focus(first!);

      await userEvent.keyboard('{Delete}');
      expect(onAskRemove).not.toHaveBeenCalled();
      await userEvent.keyboard(' ');
      await userEvent.keyboard('{Delete>5/}');

      expect(onAskRemove).toHaveBeenCalledTimes(1);
    });
  });

  describe('selecting with the pointer (#411)', () => {
    const plainRows = ['one', 'two', 'three', 'four'].map((name, index) =>
      aDownload({ id: `p${String(index + 1)}`, fileName: `${name}.pdf` }),
    );
    const course: Group = { id: 'g1', name: 'Python course' };
    const files = [
      aDownload({ id: 'f1', fileName: 'lesson-one.mp4', group: 'g1' }),
      aDownload({ id: 'f2', fileName: 'lesson-two.mp4', group: 'g1' }),
    ];
    const press = (target: Element, keys: Record<string, boolean | number> = {}) => {
      fireEvent.pointerDown(target, { button: 0, buttons: 1, ...keys });
    };
    // jsdom lays nothing out: the row under the pointer is said by hand.
    let under: Element | null = null;
    const pointerOver = (key: string) => {
      under = rowOf(key);
    };
    beforeEach(() => {
      under = null;
      // Nothing beyond the area the list scrolls in, where a spec puts one, is a row.
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: (x: number, y: number) => (x > 400 || y < 0 || y > 300 ? null : under),
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(document, 'elementFromPoint');
    });

    it('selects nothing at a press on a scroll bar inside a row (#560)', () => {
      render(<Selecting downloads={plainRows} />);
      // ViraUI draws no bar in jsdom, where nothing overflows.
      const area = document.createElement('div');
      area.innerHTML = '<div data-orientation="vertical"><div></div></div>';
      area.dataset.scrollbar = '';
      rowOf('download:p1').append(area);

      press(area.firstElementChild!.firstElementChild!);
      pointerOver('download:p3');
      fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1 });
      expect(selectedRows()).toEqual([]);
    });

    it('selects the row pressed alone', () => {
      render(<Selecting downloads={plainRows} />);

      press(screen.getByText('one.pdf'));
      expect(selectedRows()).toEqual(['download:p1']);
      press(rowOf('download:p3'));
      expect(selectedRows()).toEqual(['download:p3']);
    });

    it('adds a row with Ctrl or Cmd held, and takes it away again', () => {
      render(<Selecting downloads={plainRows} />);

      press(rowOf('download:p1'));
      press(rowOf('download:p3'), { ctrlKey: true });
      expect(selectedRows()).toEqual(['download:p1', 'download:p3']);
      press(rowOf('download:p4'), { metaKey: true });
      expect(selectedRows()).toEqual(['download:p1', 'download:p3', 'download:p4']);
      press(rowOf('download:p1'), { ctrlKey: true });
      expect(selectedRows()).toEqual(['download:p3', 'download:p4']);
    });

    it('selects the rows from the anchor with Shift, and adds them with Ctrl and Shift', () => {
      render(<Selecting downloads={plainRows} />);

      press(rowOf('download:p2'));
      press(rowOf('download:p4'), { shiftKey: true });
      expect(selectedRows()).toEqual(['download:p2', 'download:p3', 'download:p4']);
      press(rowOf('download:p1'), { shiftKey: true });
      expect(selectedRows()).toEqual(['download:p1', 'download:p2']);

      press(rowOf('download:p4'));
      press(rowOf('download:p3'), { ctrlKey: true });
      press(rowOf('download:p1'), { ctrlKey: true, shiftKey: true });
      expect(selectedRows()).toEqual(['download:p1', 'download:p2', 'download:p3', 'download:p4']);
    });

    it('toggles the row of the tile pressed alone, no key held, a group as all its files', () => {
      render(<Selecting downloads={[...plainRows, ...files]} groups={[course]} />);
      const tileOf = (key: string) => rowOf(key).querySelector('[data-tile]')!;

      press(rowOf('download:p1'));
      press(tileOf('download:p3'));
      expect(selectedRows()).toEqual(['download:p1', 'download:p3']);
      press(tileOf('group:g1'));
      expect(selectedRows()).toEqual(['download:p1', 'download:p3', 'group:g1']);
      press(tileOf('download:p3'));
      expect(selectedRows()).toEqual(['download:p1', 'group:g1']);
    });

    it('changes nothing at a press on a row’s button, nor at one of another button than the first', () => {
      render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));

      press(within(rowOf('download:p2')).getAllByRole('button')[0]!);
      press(rowOf('download:p3'), { button: 2, buttons: 2 });

      expect(selectedRows()).toEqual(['download:p1']);
    });

    it("changes nothing at a press on the text of a box's label, and begins no drag", () => {
      const bundle: Bundle = {
        id: 'b1',
        name: 'Holiday films',
        status: 'choosing',
        failure: null,
        files: [
          { name: 'Day 1.mkv', size: 1024 },
          { name: 'Day 2.mkv', size: 2048 },
        ],
        unavailable: 0,
        leftOut: 0,
        createdAt: '2026-11-23T12:00:00.000Z',
      };
      render(<Selecting downloads={plainRows} props={{ bundles: [bundle] }} />);

      press(within(rowOf('bundle:b1')).getByText('Day 1.mkv'));
      pointerOver('download:p2');
      fireEvent.pointerMove(rowOf('download:p2'), { buttons: 1 });

      expect(selectedRows()).toEqual([]);
    });

    it('selects none at a press between the rows', () => {
      render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));
      press(rowOf('download:p2'), { ctrlKey: true });

      press(screen.getByRole('treegrid', { name: 'Downloads' }));

      expect(selectedRows()).toEqual([]);
    });

    it('selects the rows a press drags over, and lets go at the release', () => {
      render(<Selecting downloads={plainRows} />);

      press(rowOf('download:p1'));
      pointerOver('download:p3');
      fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1 });
      expect(selectedRows()).toEqual(['download:p1', 'download:p2', 'download:p3']);
      pointerOver('download:p2');
      fireEvent.pointerMove(rowOf('download:p2'), { buttons: 1 });
      expect(selectedRows()).toEqual(['download:p1', 'download:p2']);

      fireEvent.pointerUp(rowOf('download:p2'));
      pointerOver('download:p4');
      fireEvent.pointerMove(rowOf('download:p4'), { buttons: 1 });
      expect(selectedRows()).toEqual(['download:p1', 'download:p2']);
    });

    it('adds the rows dragged over to what was selected, with Ctrl held', () => {
      render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));

      press(rowOf('download:p3'), { ctrlKey: true });
      pointerOver('download:p4');
      fireEvent.pointerMove(rowOf('download:p4'), { buttons: 1, ctrlKey: true });

      expect(selectedRows()).toEqual(['download:p1', 'download:p3', 'download:p4']);
    });

    it('drags on from the anchor of a press with Shift', () => {
      render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));

      press(rowOf('download:p3'), { shiftKey: true });
      pointerOver('download:p4');
      fireEvent.pointerMove(rowOf('download:p4'), { buttons: 1, shiftKey: true });

      expect(selectedRows()).toEqual(['download:p1', 'download:p2', 'download:p3', 'download:p4']);
    });

    it('keeps what a press with Ctrl took away while the pointer stays on its row', () => {
      render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));
      press(rowOf('download:p2'), { ctrlKey: true });

      press(rowOf('download:p1'), { ctrlKey: true });
      pointerOver('download:p1');
      fireEvent.pointerMove(rowOf('download:p1'), { buttons: 1, ctrlKey: true });

      expect(selectedRows()).toEqual(['download:p2']);
    });

    it('ends the drag before at a new press, and the drag at a move with no button held', () => {
      render(<Selecting downloads={plainRows} />);

      press(rowOf('download:p1'));
      press(rowOf('download:p3'));
      pointerOver('download:p3');
      fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1 });
      expect(selectedRows()).toEqual(['download:p3']);

      pointerOver('download:p4');
      fireEvent.pointerMove(rowOf('download:p4'), { buttons: 0 });
      fireEvent.pointerMove(rowOf('download:p4'), { buttons: 1 });
      expect(selectedRows()).toEqual(['download:p3']);
    });

    it('stops hearing the pointer when the list leaves during a drag', () => {
      const { unmount } = render(<Selecting downloads={plainRows} />);
      press(rowOf('download:p1'));
      const letGo = vi.spyOn(window, 'removeEventListener');

      unmount();

      expect(letGo.mock.calls.map(([type]) => type).sort()).toEqual([
        'pointercancel',
        'pointermove',
        'pointerup',
      ]);
    });

    it('reaches the row beside the pointer when a drag leaves the list at its side', () => {
      render(<Selecting downloads={plainRows} />);
      vi.spyOn(
        screen.getByRole('treegrid', { name: 'Downloads' }),
        'getBoundingClientRect',
      ).mockReturnValue(DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 300 }));

      press(rowOf('download:p1'), { clientX: 200, clientY: 50 });
      pointerOver('download:p3');
      // Beside the list.
      fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1, clientX: 600, clientY: 150 });

      expect(selectedRows()).toEqual(['download:p1', 'download:p2', 'download:p3']);
    });

    it('scrolls the list while a drag holds the pointer by its edge, selecting the rows it reaches', () => {
      const scroller = document.createElement('div');
      let scrolled = 0;
      Object.defineProperty(scroller, 'scrollTop', {
        get: () => scrolled,
        set: (to: number) => {
          scrolled = to;
        },
      });
      vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 0, y: 100, width: 400, height: 200 }),
      );
      const frames: FrameRequestCallback[] = [];
      vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
      vi.stubGlobal('cancelAnimationFrame', () => {
        frames.length = 0;
      });
      const nextFrame = () => {
        act(() => {
          frames.shift()?.(0);
        });
      };
      try {
        render(<Selecting downloads={plainRows} props={{ scroller: { current: scroller } }} />);

        press(rowOf('download:p1'), { clientY: 150 });
        pointerOver('download:p2');
        // 16 px into the bottom edge's 32: half the most a frame scrolls.
        fireEvent.pointerMove(rowOf('download:p2'), { buttons: 1, clientY: 284 });
        expect(selectedRows()).toEqual(['download:p1', 'download:p2']);
        pointerOver('download:p3');
        nextFrame();
        expect(scrolled).toBe(8);
        expect(selectedRows()).toEqual(['download:p1', 'download:p2', 'download:p3']);
        // Held still, it goes on scrolling.
        nextFrame();
        expect(scrolled).toBe(16);
        // Beyond the edge: the most, and the row at the edge is reached.
        pointerOver('download:p4');
        fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1, clientY: 340 });
        expect(selectedRows()).toEqual([
          'download:p1',
          'download:p2',
          'download:p3',
          'download:p4',
        ]);
        nextFrame();
        expect(scrolled).toBe(32);

        fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1, clientY: 200 });
        nextFrame();
        expect(scrolled).toBe(32);
        expect(frames).toEqual([]);

        fireEvent.pointerMove(rowOf('download:p3'), { buttons: 1, clientY: 340 });
        expect(frames).toHaveLength(1);
        fireEvent.pointerUp(rowOf('download:p3'));
        expect(frames).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('opens a completed file at a double click, and opens a group, as before', async () => {
      const open = vi.fn();
      const onToggle = vi.fn();
      const done = aDownload({ id: 'c1', fileName: 'film.mkv', status: DownloadStatus.Completed });
      render(
        <Selecting
          downloads={[done, ...files]}
          groups={[course]}
          props={{ actions: { ...rowActions(), open }, onToggle }}
        />,
      );

      await userEvent.dblClick(screen.getByText('film.mkv'));
      await userEvent.dblClick(screen.getByText('Python course'));

      expect(open).toHaveBeenCalledWith('c1');
      expect(onToggle).toHaveBeenCalledTimes(1);
      expect(selectedRows()).toEqual(['group:g1']);
    });
  });

  describe('copying the names of the selected rows (#411)', () => {
    const rows = [
      aDownload({ id: 'p1', fileName: 'report.pdf' }),
      aDownload({ id: 'p2', fileName: 'film.mkv' }),
      aDownload({ id: 'p3', fileName: 'notes.txt' }),
    ];
    const copyOn = (target: Element) => {
      const setData = vi.fn();
      const event = createEvent.copy(target, { clipboardData: { setData } });
      fireEvent(target, event);
      return { setData, cancelled: event.defaultPrevented };
    };

    it('puts the names of the selected rows on the clipboard, one a line, in place of the copy', () => {
      const onCopied = vi.fn();
      render(
        listOf(rows, [], { selection: still(new Set(['download:p1', 'download:p3'])), onCopied }),
      );

      const { setData, cancelled } = copyOn(rowOf('download:p2'));

      expect(setData).toHaveBeenCalledExactlyOnceWith('text/plain', 'report.pdf\nnotes.txt');
      expect(cancelled).toBe(true);
      expect(onCopied).toHaveBeenCalledExactlyOnceWith(2);
    });

    it('does nothing of a copy while no row is selected', () => {
      const onCopied = vi.fn();
      render(listOf(rows, [], { onCopied }));

      const { setData, cancelled } = copyOn(rowOf('download:p2'));

      expect(setData).not.toHaveBeenCalled();
      expect(cancelled).toBe(false);
      expect(onCopied).not.toHaveBeenCalled();
    });
  });
});
