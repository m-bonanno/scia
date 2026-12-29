import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { aPlace } from '@/test/a-place.ts';
import type { RowActions } from './download-row.tsx';
import { type GroupActions, GroupRow } from './group-row.tsx';
import { rowKeyOf } from './row-place.ts';

const COURSE: Group = { id: 'g1', name: 'Python course' };

let next = 0;
const aFile = (overrides: Partial<Download> = {}): Download => {
  next += 1;
  const id = `f${String(next)}`;
  return aDownload({ id, fileName: `${id}.mp4`, group: COURSE.id, ...overrides });
};

const completed = (overrides: Partial<Download> = {}) =>
  aFile({
    status: DownloadStatus.Completed,
    downloadedBytes: 1000,
    totalBytes: 1000,
    bytesPerSecond: 0,
    ...overrides,
  });
const failed = (overrides: Partial<Download> = {}) =>
  aFile({ status: DownloadStatus.Failed, ...overrides });
const queued = (overrides: Partial<Download> = {}) =>
  aFile({ status: DownloadStatus.Queued, downloadedBytes: 0, bytesPerSecond: 0, ...overrides });
const paused = (overrides: Partial<Download> = {}) =>
  aFile({ status: DownloadStatus.Paused, bytesPerSecond: 0, ...overrides });

function groupActions(overrides: Partial<GroupActions> = {}): GroupActions {
  return {
    pause: vi.fn(),
    resume: vi.fn(),
    retry: vi.fn(),
    remove: vi.fn(),
    trash: vi.fn(),
    openFolder: vi.fn(),
    ...overrides,
  };
}

function rowActions(overrides: Partial<RowActions> = {}): RowActions {
  return {
    start: vi.fn(),
    startNow: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    remove: vi.fn(),
    trash: vi.fn(),
    reveal: vi.fn(),
    open: vi.fn(),
    chooseFolder: undefined,
    limitSpeed: vi.fn(),
    reportProblem: vi.fn(),
    ...overrides,
  };
}

interface Drawn {
  readonly files: readonly Download[];
  readonly shown?: readonly Download[];
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly actions?: GroupActions;
  readonly rows?: RowActions;
}

function drawn({
  files,
  shown = files,
  expanded = false,
  onToggle = vi.fn(),
  actions = groupActions(),
  rows = rowActions(),
}: Drawn) {
  return (
    <GroupRow
      place={aPlace(rowKeyOf('group', COURSE.id))}
      placeOfFile={(file, position) =>
        aPlace(rowKeyOf('download', file.id), { level: 2, position, of: shown.length })
      }
      group={COURSE}
      files={files}
      shown={shown}
      expanded={expanded}
      onToggle={onToggle}
      actions={actions}
      rowActions={rows}
    />
  );
}

const disclosure = () => screen.getByRole('button', { name: 'Files' });
// The rows the disclosure names: a hidden element has no accessible name to be found by.
function filesList(): HTMLElement {
  const list = document.getElementById(disclosure().getAttribute('aria-controls') ?? '');
  if (list === null) throw new Error('The disclosure names no element.');
  return list;
}

const groupRow = () => screen.getByRole('row', { name: /^Python course \S/ });

describe('GroupRow narrowed by a search (#489)', () => {
  it('opens into the files it shows, its line and its Remove still the whole group’s', async () => {
    const files = [completed(), completed(), queued()];
    render(drawn({ files, shown: [files[2]!], expanded: true }));

    expect(within(filesList()).getAllByRole('row')).toHaveLength(1);
    expect(groupRow()).toHaveAccessibleName(/2 of 3 done/);
    await userEvent.click(within(groupRow()).getByRole('button', { name: 'Remove' }));
    expect(within(groupRow()).getByRole('button', { name: 'Delete 1 unfinished' })).toBeVisible();
  });
});

describe('GroupRow (#214)', () => {
  it('is a row of the tree grid, named by its name and its line, that says whether it is open', () => {
    const { rerender } = render(drawn({ files: [aFile(), queued()] }));
    const row = groupRow();

    expect(row).toHaveAttribute('data-row', 'group:g1');
    expect(row).toHaveAttribute('aria-level', '1');
    expect(row).toHaveAttribute('aria-posinset', '1');
    expect(row).toHaveAttribute('aria-setsize', '1');
    expect(row).toHaveAttribute('tabindex', '-1');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row).not.toHaveAccessibleName(/Files/);
    expect(within(row).getByRole('gridcell')).toContainElement(disclosure());
    // Collapsed, the rows of its files are there to be named, hidden and empty.
    expect(filesList()).toHaveAttribute('role', 'rowgroup');

    rerender(drawn({ files: [aFile(), queued()], expanded: true }));
    expect(groupRow()).toHaveAttribute('aria-expanded', 'true');
    expect(disclosure()).toHaveAttribute('aria-expanded', 'true');
  });

  it('arrives collapsed: its disclosure names the list it hides, and no file is drawn', () => {
    const files = [aFile(), queued()];
    render(drawn({ files }));

    expect(screen.getByText('Python course')).toHaveAttribute('data-tip', '');
    expect(disclosure()).toHaveAttribute('aria-expanded', 'false');
    const list = filesList();
    expect(list).toHaveAttribute('aria-label', 'Files of Python course');
    expect(list).not.toBeVisible();
    expect(list).toBeEmptyDOMElement();
    expect(screen.queryByText('f1.mp4')).not.toBeInTheDocument();
  });

  it('says how many files are done, and its twin for a screen reader', () => {
    render(drawn({ files: [completed(), aFile(), queued()] }));

    expect(screen.getByText('1/3')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('1 of 3 done')).toBeInTheDocument();
  });

  it('draws its failed files’ count in the colour of a failure, and the rest in the quiet one', () => {
    render(drawn({ files: [aFile(), failed(), failed()] }));

    const count = screen.getByText('2 failed');
    expect(count).toHaveAttribute('data-text-tone', 'danger');
    expect(count.closest('[data-tip]')).toHaveAttribute('data-text-tone', 'muted');
  });

  it('draws no bar once every file is completed', () => {
    render(drawn({ files: [completed(), completed()] }));

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('asks to be toggled at a press of its disclosure, once however it is repeated', async () => {
    const onToggle = vi.fn();
    render(drawn({ files: [aFile()], onToggle }));

    await userEvent.click(disclosure());
    expect(onToggle).toHaveBeenCalledOnce();

    fireEvent.click(disclosure(), { detail: 1 });
    fireEvent.click(disclosure(), { detail: 2 });
    expect(onToggle).toHaveBeenCalledTimes(2);

    disclosure().focus();
    await userEvent.keyboard('{Enter>5/}');
    expect(onToggle).toHaveBeenCalledTimes(3);
  });

  describe('walked with the keys (#442)', () => {
    it('opens at → on its row, keeping the focus there, and goes into "Files" at → once open', async () => {
      const onToggle = vi.fn();
      const files = [aFile()];
      const { rerender } = render(drawn({ files, onToggle }));
      groupRow().focus();

      await userEvent.keyboard('{ArrowRight}');
      expect(onToggle).toHaveBeenCalledOnce();
      expect(groupRow()).toHaveFocus();

      rerender(drawn({ files, onToggle, expanded: true }));
      await userEvent.keyboard('{ArrowRight}');
      expect(onToggle).toHaveBeenCalledOnce();
      expect(disclosure()).toHaveFocus();
    });

    it('closes at ← on its row once open, and not while closed', async () => {
      const onToggle = vi.fn();
      const files = [aFile()];
      const { rerender } = render(drawn({ files, onToggle }));
      groupRow().focus();

      await userEvent.keyboard('{ArrowLeft}');
      expect(onToggle).not.toHaveBeenCalled();

      rerender(drawn({ files, onToggle, expanded: true }));
      await userEvent.keyboard('{ArrowLeft}');
      expect(onToggle).toHaveBeenCalledOnce();
      expect(groupRow()).toHaveFocus();
    });

    it('opens and closes at Enter on its row, once however long it is held', async () => {
      const onToggle = vi.fn();
      render(drawn({ files: [aFile()], onToggle }));
      groupRow().focus();

      await userEvent.keyboard('{Enter}');
      expect(onToggle).toHaveBeenCalledOnce();
      await userEvent.keyboard('{Enter>5/}');
      expect(onToggle).toHaveBeenCalledTimes(2);
    });

    it('leaves the keys of its controls to them', async () => {
      const onToggle = vi.fn();
      render(drawn({ files: [aFile()], onToggle }));
      screen.getByRole('button', { name: 'Remove' }).focus();

      await userEvent.keyboard('{ArrowRight}{ArrowLeft}');
      expect(onToggle).not.toHaveBeenCalled();
    });
  });

  it('draws its files expanded, in their order, each with its own actions', async () => {
    const rows = rowActions();
    const files = [completed(), aFile(), queued()];
    render(drawn({ files, expanded: true, rows }));

    expect(disclosure()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('rowgroup', { name: 'Files of Python course' })).toBe(filesList());
    const items = within(filesList()).getAllByRole('row');
    expect(items.map((item) => item.getAttribute('aria-level'))).toEqual(['2', '2', '2']);
    expect(items.map((item) => item.getAttribute('aria-posinset'))).toEqual(['1', '2', '3']);
    expect(items.map((item) => item.getAttribute('aria-setsize'))).toEqual(['3', '3', '3']);
    expect(items.map((item) => item.dataset.row)).toEqual(
      files.map((file) => `download:${file.id}`),
    );
    // Its files are rows beside the group's, never inside it.
    expect(groupRow()).not.toContainElement(items[0] ?? null);
    expect(items.map((item) => within(item).getByText(/\.mp4$/).textContent)).toEqual(
      files.map((file) => file.fileName),
    );
    expect(items[0]).toHaveAttribute('data-surface-has-color', 'false');

    await userEvent.click(within(items[1] ?? document.body).getByRole('button', { name: 'Pause' }));
    expect(rows.pause).toHaveBeenCalledExactlyOnceWith(files[1]?.id);
  });

  it('pauses every queued and running file, or resumes every paused one, from one element', async () => {
    const actions = groupActions();
    const running = aFile();
    const waiting = queued();
    const stopped = paused();
    const done = completed();
    const { rerender } = render(drawn({ files: [running, waiting, stopped, done], actions }));
    const main = screen.getByRole('button', { name: 'Pause' });
    main.focus();
    await userEvent.keyboard('{Enter}');
    expect(actions.pause).toHaveBeenCalledExactlyOnceWith([running.id, waiting.id]);

    const pausedNow = paused({ id: running.id });
    rerender(drawn({ files: [pausedNow, stopped, done], actions }));
    expect(screen.getByRole('button', { name: 'Resume' })).toBe(main);
    expect(main).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(actions.resume).toHaveBeenCalledExactlyOnceWith([pausedNow.id, stopped.id]);
  });

  it('offers neither Pause nor Resume when nothing can pause or resume', () => {
    render(drawn({ files: [completed(), failed()] }));

    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument();
  });

  it('retries its failed files, and only those, once however the press is repeated', async () => {
    const actions = groupActions();
    const one = failed();
    const two = failed();
    render(drawn({ files: [aFile(), one, completed(), two], actions }));
    const retry = screen.getByRole('button', { name: 'Retry 2 failed' });

    fireEvent.click(retry, { detail: 1 });
    fireEvent.click(retry, { detail: 2 });
    retry.focus();
    await userEvent.keyboard('{Enter>5/}');

    expect(actions.retry).toHaveBeenCalledTimes(2);
    expect(actions.retry).toHaveBeenLastCalledWith([one.id, two.id]);
  });

  it('offers its folder only inside the desktop app, and once a file has bytes', async () => {
    const actions = groupActions();
    const { rerender } = render(drawn({ files: [queued(), queued()], actions }));
    expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument();

    rerender(drawn({ files: [aFile(), queued()], actions }));
    await userEvent.click(screen.getByRole('button', { name: 'Open folder' }));
    expect(actions.openFolder).toHaveBeenCalledExactlyOnceWith(COURSE.id);

    rerender(drawn({ files: [completed()], actions: groupActions({ openFolder: undefined }) }));
    expect(screen.queryByRole('button', { name: 'Open folder' })).not.toBeInTheDocument();
  });

  it('asks before taking finished files off the list, and removes at the second press only', async () => {
    const actions = groupActions();
    const files = [completed(), completed(), completed()];
    render(drawn({ files, actions }));
    const remove = screen.getByRole('button', { name: 'Remove' });

    await userEvent.click(remove);
    expect(actions.remove).not.toHaveBeenCalled();
    expect(remove).toHaveTextContent('Remove 3');
    expect(remove).not.toHaveAttribute('data-variant', 'destructive');

    await userEvent.click(remove);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(files.map((file) => file.id));
  });

  it('says how many unfinished files a removal deletes, in the colour of what cannot be undone', async () => {
    const actions = groupActions();
    const files = [completed(), aFile(), failed()];
    render(drawn({ files, actions }));
    const remove = screen.getByRole('button', { name: 'Remove' });

    await userEvent.click(remove);
    expect(remove).toHaveTextContent('Delete 2 unfinished');
    expect(remove).toHaveAttribute('data-variant', 'destructive');

    await userEvent.click(remove);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(files.map((file) => file.id));
  });

  it('toggles at a double click on the card, and moves the focus to its disclosure', () => {
    const onToggle = vi.fn();
    render(drawn({ files: [aFile()], onToggle }));
    const name = screen.getByText('Python course');

    fireEvent.click(name, { detail: 1 });
    fireEvent.click(name, { detail: 2 });
    fireEvent.doubleClick(name);

    expect(onToggle).toHaveBeenCalledOnce();
    expect(disclosure()).toHaveFocus();
  });

  it('leaves a double click on a button to that button', () => {
    const onToggle = vi.fn();
    render(drawn({ files: [aFile()], onToggle }));

    fireEvent.doubleClick(screen.getByRole('button', { name: 'Pause' }));

    expect(onToggle).not.toHaveBeenCalled();
  });

  it('leaves a double click on a file to that file: it opens, and the group stays as it is', async () => {
    const onToggle = vi.fn();
    const rows = rowActions();
    const done = completed();
    render(drawn({ files: [done, aFile()], expanded: true, onToggle, rows }));

    await userEvent.dblClick(screen.getByText(done.fileName));

    expect(rows.open).toHaveBeenCalledExactlyOnceWith(done.id);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('takes the focus from a file it collapses onto its disclosure, by a press or a double click', () => {
    const onToggle = vi.fn();
    render(drawn({ files: [aFile(), paused()], expanded: true, onToggle }));
    const fileButton = () =>
      within(filesList()).getAllByRole('button', { name: 'Cancel and delete' })[1];

    fileButton()?.focus();
    // A press that gives no focus of its own: the button the focus was on is inside the files.
    fireEvent.click(disclosure());
    expect(disclosure()).toHaveFocus();

    fileButton()?.focus();
    fireEvent.doubleClick(screen.getByText('Python course'));
    expect(disclosure()).toHaveFocus();
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('hands the focus to Remove when Retry leaves under it', () => {
    const files = [completed(), failed()];
    const { rerender } = render(drawn({ files }));
    screen.getByRole('button', { name: 'Retry 1 failed' }).focus();

    rerender(drawn({ files: [completed(), queued()] }));

    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });

  it('hands the focus to Remove when its main slot leaves under it', () => {
    const { rerender } = render(drawn({ files: [completed(), aFile()] }));
    screen.getByRole('button', { name: 'Pause' }).focus();

    rerender(drawn({ files: [completed(), completed()] }));

    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();
  });

  it('hands on only a focus that was on the control that left', () => {
    const running = aFile();
    const broken = failed();
    const { rerender } = render(drawn({ files: [running, broken], expanded: true }));
    // The failed file's own ×, inside the list: it leaves with the file, and Retry with it.
    within(filesList()).getAllByRole('button', { name: 'Cancel and delete' })[1]?.focus();

    rerender(drawn({ files: [running], expanded: true }));

    expect(screen.queryByRole('button', { name: /^Retry/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).not.toHaveFocus();
  });

  it('moves the finished files of a group to the trash at the second press, and its unfinished ones with them', async () => {
    const actions = groupActions();
    const done = [completed(), completed()];
    const pending = queued();
    render(drawn({ files: [...done, pending], actions }));
    const trash = screen.getByRole('button', { name: 'Move to trash' });

    await userEvent.click(trash);
    expect(trash).toHaveAccessibleName('Trash 2, delete 1 unfinished');
    expect(trash).toHaveAttribute('data-variant', 'destructive');
    expect(actions.trash).not.toHaveBeenCalled();
    await userEvent.click(trash);

    expect(actions.trash).toHaveBeenCalledExactlyOnceWith(
      [...done, pending].map((file) => file.id),
    );
  });

  it('counts the finished files in the question and says the unfinished ones go too', async () => {
    render(drawn({ files: [completed(), queued()], actions: groupActions() }));
    const trash = screen.getByRole('button', { name: 'Move to trash' });

    await userEvent.click(trash);

    expect(trash).toHaveAccessibleName('Trash 1, delete 1 unfinished');
  });

  it('asks for the trash of a group whose files are all finished without the destructive colour', async () => {
    render(drawn({ files: [completed(), completed()], actions: groupActions() }));
    const trash = screen.getByRole('button', { name: 'Move to trash' });

    await userEvent.click(trash);

    expect(trash).toHaveAccessibleName('Move 2 to trash');
    expect(trash).not.toHaveAttribute('data-variant', 'destructive');
  });

  it('says the whole of a line that can be cut in its tooltip, as it is seen', () => {
    render(drawn({ files: [completed(), queued()] }));

    const line = screen.getByText('1/2').closest('[data-tip]');
    expect(line).toHaveAttribute('data-tip', '');
    expect(line).toHaveAttribute('data-whole', '1/2 · Queued');
  });

  it('offers no trash while no file of the group is finished', () => {
    render(drawn({ files: [queued(), queued()], actions: groupActions() }));

    expect(screen.queryByRole('button', { name: 'Move to trash' })).not.toBeInTheDocument();
  });
});
