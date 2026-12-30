import type { Bundle } from '@scia/contracts';
import { BundleFailure, BundleStatus } from '@scia/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InGrid } from '@/components/in-grid.ts';
import { aPlace } from '@/test/a-place.ts';
import { BundleRow } from './bundle-row.tsx';

const choosing: Bundle = {
  id: 'b1',
  name: 'Holiday films',
  status: BundleStatus.Choosing,
  failure: null,
  files: [
    { name: 'Day 1.mkv', size: 1024 },
    { name: 'Day 2.mkv', size: 2048 },
    { name: 'notes.nfo', size: 10 },
  ],
  unavailable: 0,
  leftOut: 0,
  createdAt: '2026-11-23T12:00:00.000Z',
};

// `started`: whether the engine took the files — a refusal gives the row back.
function row(bundle: Bundle, started = true) {
  const actions = {
    start: vi.fn((_id: string, _files: readonly number[]) => Promise.resolve(started)),
    retry: vi.fn(),
    remove: vi.fn(),
  };
  const view = render(<BundleRow place={aPlace('bundle:b1')} bundle={bundle} actions={actions} />);
  return { actions, view, item: within(screen.getByRole('row')) };
}

describe('BundleRow', () => {
  it('is a row of the tree grid, named by its name and its line, at the place it is given', () => {
    render(
      <BundleRow
        place={aPlace('bundle:b1', { position: 1, of: 2 })}
        bundle={choosing}
        actions={{ start: vi.fn(), retry: vi.fn(), remove: vi.fn() }}
      />,
    );
    const row = screen.getByRole('row', { name: /^Holiday films \S/ });

    expect(row).toHaveAttribute('data-row', 'bundle:b1');
    expect(row).toHaveAttribute('aria-level', '1');
    expect(row).toHaveAttribute('aria-posinset', '1');
    expect(row).toHaveAttribute('aria-setsize', '2');
    expect(row).toHaveAttribute('tabindex', '-1');
    // Its boxes are in its cell; their names are not the row's.
    expect(row).not.toHaveAccessibleName(/Day 1/);
    expect(within(row).getByRole('gridcell')).toContainElement(
      screen.getByRole('checkbox', { name: 'All files' }),
    );
  });

  it('lists the files behind the link, all ticked, and downloads them all at one press', async () => {
    const { actions, item } = row(choosing);

    expect(item.getByText('Holiday films')).toBeInTheDocument();
    const files = item.getByRole('group', { name: 'Files of Holiday films' });
    for (const name of ['Day 1.mkv', 'Day 2.mkv', 'notes.nfo']) {
      expect(within(files).getByRole('checkbox', { name: new RegExp(name) })).toBeChecked();
    }
    await userEvent.click(item.getByRole('button', { name: 'Download 3 files' }));

    expect(actions.start).toHaveBeenCalledExactlyOnceWith('b1', [0, 1, 2]);
  });

  it('says that a file with no name is named later, and no size it does not know (#915)', () => {
    const { item } = row({
      ...choosing,
      files: [
        { name: null, size: 1024 },
        { name: 'Day 2.mkv', size: null },
      ],
    });

    expect(item.getByRole('checkbox', { name: /^Named when it starts\s?1\sKB$/ })).toBeChecked();
    expect(item.getByRole('checkbox', { name: 'Day 2.mkv' })).toBeChecked();
  });

  it('has no box for every file over the only one it lists (#864)', async () => {
    const { actions, item } = row({
      ...choosing,
      files: choosing.files.slice(0, 1),
      unavailable: 2,
    });

    expect(item.getAllByRole('checkbox')).toEqual([
      item.getByRole('checkbox', { name: /Day 1\.mkv/ }),
    ]);
    await userEvent.click(item.getByRole('button', { name: 'Download 1 file' }));

    expect(actions.start).toHaveBeenCalledExactlyOnceWith('b1', [0]);
  });

  it('downloads only the files left ticked', async () => {
    const { actions, item } = row(choosing);

    await userEvent.click(item.getByRole('checkbox', { name: /Day 2\.mkv/ }));
    await userEvent.click(item.getByRole('button', { name: 'Download 2 files' }));

    expect(actions.start).toHaveBeenCalledExactlyOnceWith('b1', [0, 2]);
  });

  it('ticks and unticks every file at once, and says when only some are ticked', async () => {
    const { actions, item } = row(choosing);
    const all = item.getByRole('checkbox', { name: 'All files' });

    await userEvent.click(all);
    for (const box of item.getAllByRole('checkbox').filter((each) => each !== all)) {
      expect(box).not.toBeChecked();
    }
    expect(item.getByRole('button', { name: 'Download' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(item.getByRole('button', { name: 'Download' }));
    expect(actions.start).not.toHaveBeenCalled();

    await userEvent.click(item.getByRole('checkbox', { name: /notes\.nfo/ }));
    expect(all).toBePartiallyChecked();
    await userEvent.click(all);
    expect(item.getByRole('button', { name: 'Download 3 files' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });

  it('says one file in the singular', async () => {
    const { item } = row(choosing);

    await userEvent.click(item.getByRole('checkbox', { name: /Day 1\.mkv/ }));
    await userEvent.click(item.getByRole('checkbox', { name: /Day 2\.mkv/ }));

    expect(item.getByRole('button', { name: 'Download 1 file' })).toBeInTheDocument();
  });

  it('starts the files once, however often Download is pressed', async () => {
    // Refused at once: each press that is one finds the row given back.
    const { actions, item } = row(choosing, false);

    await userEvent.dblClick(item.getByRole('button', { name: 'Download 3 files' }));
    item.getByRole('button', { name: 'Download 3 files' }).focus();
    await userEvent.keyboard('{Enter>4/}');

    expect(actions.start).toHaveBeenCalledTimes(2);
  });

  it('holds the choice once it is sent: Download says it does nothing and the boxes stay as they are, until a refusal gives them back', async () => {
    const { actions, item } = row(choosing);
    let settle: (started: boolean) => void = () => undefined;
    actions.start.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const download = item.getByRole('button', { name: 'Download 3 files' });

    await userEvent.click(download);
    await userEvent.click(item.getByRole('checkbox', { name: /Day 2\.mkv/ }));
    expect(item.getByRole('checkbox', { name: /Day 2\.mkv/ })).toBeChecked();
    await userEvent.click(item.getByRole('checkbox', { name: 'All files' }));
    expect(item.getByRole('checkbox', { name: 'All files' })).toBeChecked();
    await userEvent.click(download);

    expect(actions.start).toHaveBeenCalledExactlyOnceWith('b1', [0, 1, 2]);
    expect(download).toHaveAttribute('aria-disabled', 'true');
    expect(download).toHaveAccessibleName('Download 3 files');
    await vi.waitFor(() => {
      expect(download).toHaveAttribute('aria-busy', 'true');
    });
    for (const box of item.getAllByRole('checkbox')) {
      expect(box).toBeChecked();
      expect(box).toHaveAttribute('aria-disabled', 'true');
    }

    settle(false);
    await vi.waitFor(() => {
      expect(download).not.toHaveAttribute('aria-disabled');
    });
    expect(download).not.toHaveAttribute('aria-busy');
    await userEvent.click(item.getByRole('checkbox', { name: /Day 2\.mkv/ }));
    await userEvent.click(item.getByRole('button', { name: 'Download 2 files' }));
    expect(actions.start).toHaveBeenLastCalledWith('b1', [0, 2]);
  });

  it('keeps "All files" saying that some are ticked when it is pressed while the choice is held, and after a refusal', async () => {
    const { actions, item } = row(choosing);
    let settle: (started: boolean) => void = () => undefined;
    actions.start.mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const all = item.getByRole('checkbox', { name: 'All files' });
    await userEvent.click(item.getByRole('checkbox', { name: /Day 2\.mkv/ }));
    await userEvent.click(item.getByRole('button', { name: 'Download 2 files' }));

    await userEvent.click(all);

    expect(all).toBePartiallyChecked();
    expect(all).not.toBeChecked();
    settle(false);
    await vi.waitFor(() => {
      expect(all).not.toHaveAttribute('aria-disabled');
    });
    expect(all).toBePartiallyChecked();
  });

  it('keeps the choice held once the engine took it, while the row is on its way out', async () => {
    const { actions, item } = row(choosing);
    const download = item.getByRole('button', { name: 'Download 3 files' });

    await userEvent.click(download);
    await userEvent.click(download);

    expect(actions.start).toHaveBeenCalledOnce();
    expect(download).toHaveAttribute('aria-disabled', 'true');
  });

  it('forgets it once however often Remove is pressed, by the pointer or by a held Enter', async () => {
    const pressed = row(choosing);
    await userEvent.dblClick(pressed.item.getByRole('button', { name: 'Remove' }));
    expect(pressed.actions.remove).toHaveBeenCalledOnce();
    pressed.view.unmount();

    const held = row(choosing);
    held.item.getByRole('button', { name: 'Remove' }).focus();
    await userEvent.keyboard('{Enter>5/}');
    expect(held.actions.remove).toHaveBeenCalledOnce();
  });

  it('says what each file weighs beside its name', () => {
    const { item } = row(choosing);

    expect(item.getByRole('checkbox', { name: /Day 2\.mkv/ })).toHaveAccessibleName(
      expect.stringContaining('2'),
    );
  });

  it('says it is asking the service, on a bar that does not know how far, with nothing to tick', () => {
    const { item } = row({ ...choosing, status: BundleStatus.Opening, files: [] });

    expect(item.getByText('Opening through AllDebrid…')).toBeInTheDocument();
    expect(item.getByRole('progressbar', { name: 'Opened by AllDebrid' })).not.toHaveAttribute(
      'aria-valuenow',
    );
    expect(item.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(item.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  const refused: Bundle = {
    ...choosing,
    status: BundleStatus.Failed,
    failure: BundleFailure.Refused,
    files: [],
  };

  it('says why it gave no files, and offers Retry once however often it is pressed', async () => {
    const { actions, item } = row(refused);

    expect(item.getByText('AllDebrid could not open this link.')).toBeInTheDocument();
    await userEvent.dblClick(item.getByRole('button', { name: 'Retry' }));

    expect(actions.retry).toHaveBeenCalledExactlyOnceWith('b1');
    expect(item.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('hands the focus to Remove when Retry leaves under its press', async () => {
    const { item } = row(refused);

    await userEvent.click(item.getByRole('button', { name: 'Retry' }));

    expect(item.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });

  it('forgets it at Remove, in every state', async () => {
    for (const status of [BundleStatus.Opening, BundleStatus.Choosing]) {
      const { actions, item, view } = row({ ...choosing, status });
      await userEvent.click(item.getByRole('button', { name: 'Remove' }));
      expect(actions.remove).toHaveBeenCalledExactlyOnceWith('b1');
      view.unmount();
    }
  });

  describe('its boxes walked with ↑ and ↓ (#442)', () => {
    const scrolled = vi.fn<(this: Element, options?: ScrollIntoViewOptions) => void>();
    beforeEach(() => {
      scrolled.mockReset();
      Element.prototype.scrollIntoView = scrolled;
    });
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    });

    it('goes box to box, "All files" first, and keeps the one reached in sight with its line', async () => {
      const { item } = row(choosing);
      const box = (name: RegExp | string) => item.getByRole('checkbox', { name });
      box('All files').focus();

      await userEvent.keyboard('{ArrowDown}');
      expect(box(/^Day 1\.mkv/)).toHaveFocus();
      expect(scrolled.mock.contexts.at(-1)).toBe(box(/^Day 1\.mkv/).closest('[data-line]'));
      expect(scrolled).toHaveBeenLastCalledWith({ block: 'nearest' });
      await userEvent.keyboard('{ArrowDown}{ArrowDown}');
      expect(box(/^notes\.nfo/)).toHaveFocus();
      await userEvent.keyboard('{ArrowUp}');
      expect(box(/^Day 2\.mkv/)).toHaveFocus();
    });

    it('goes from the last box to Download at ↓, and back at ↑', async () => {
      const { item } = row(choosing);
      const last = item.getByRole('checkbox', { name: /^notes\.nfo/ });
      const download = item.getByRole('button', { name: 'Download 3 files' });
      last.focus();

      await userEvent.keyboard('{ArrowDown}');
      expect(download).toHaveFocus();
      await userEvent.keyboard('{ArrowUp}');
      expect(last).toHaveFocus();
      expect(scrolled.mock.contexts.at(-1)).toBe(last.closest('[data-line]'));
    });

    it('stops a held ↓ at the last box', () => {
      const { item } = row(choosing);
      const last = item.getByRole('checkbox', { name: /^notes\.nfo/ });
      last.focus();

      fireEvent.keyDown(last, { key: 'ArrowDown', repeat: true });

      expect(last).toHaveFocus();
    });

    it('leaves ↓ on Download to the list, which goes to the row after', () => {
      const { item } = row(choosing);

      expect(
        fireEvent.keyDown(item.getByRole('button', { name: 'Download 3 files' }), {
          key: 'ArrowDown',
        }),
      ).toBe(true);
    });

    it('goes nowhere past the first box, and keeps the key from the list', async () => {
      const prevented: boolean[] = [];
      const heard = (event: KeyboardEvent) => {
        prevented.push(event.defaultPrevented);
      };
      const { item } = row(choosing);
      // Heard past React's own listeners, as the list's would be: prevented, it skips the key.
      document.addEventListener('keydown', heard);
      const box = (name: RegExp | string) => item.getByRole('checkbox', { name });

      box('All files').focus();
      await userEvent.keyboard('{ArrowUp}');
      expect(box('All files')).toHaveFocus();

      document.removeEventListener('keydown', heard);
      expect(prevented).toEqual([true]);
    });

    it('ticks the box it is on at Space', async () => {
      const { item } = row(choosing);
      item.getByRole('checkbox', { name: 'All files' }).focus();

      await userEvent.keyboard('{ArrowDown} ');

      expect(item.getByRole('checkbox', { name: /^Day 1\.mkv/ })).not.toBeChecked();
      expect(item.getByRole('checkbox', { name: 'All files' })).toBePartiallyChecked();
    });
  });

  it('inside a grid, takes its Download, its boxes and Remove out of the Tab order', () => {
    render(
      <InGrid value>
        <BundleRow
          place={aPlace('bundle:b1')}
          bundle={choosing}
          actions={{ start: vi.fn(), retry: vi.fn(), remove: vi.fn() }}
        />
      </InGrid>,
    );
    const item = within(screen.getByRole('row'));

    expect(item.getByRole('button', { name: 'Download 3 files' })).toHaveAttribute(
      'tabindex',
      '-1',
    );
    for (const box of item.getAllByRole('checkbox')) expect(box).toHaveAttribute('tabindex', '-1');
    expect(item.getByRole('button', { name: 'Remove' })).toHaveAttribute('tabindex', '-1');
  });
});
