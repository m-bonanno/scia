import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import type { RowActions } from './download-row.tsx';
import { type GroupActions, GroupRow } from './group-row.tsx';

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
    openFolder: vi.fn(),
    ...overrides,
  };
}

function rowActions(overrides: Partial<RowActions> = {}): RowActions {
  return {
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    remove: vi.fn(),
    reveal: vi.fn(),
    open: vi.fn(),
    ...overrides,
  };
}

interface Drawn {
  readonly files: readonly Download[];
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly actions?: GroupActions;
  readonly rows?: RowActions;
}

function drawn({
  files,
  expanded = false,
  onToggle = vi.fn(),
  actions = groupActions(),
  rows = rowActions(),
}: Drawn) {
  return (
    <ul>
      <GroupRow
        group={COURSE}
        files={files}
        expanded={expanded}
        onToggle={onToggle}
        actions={actions}
        rowActions={rows}
      />
    </ul>
  );
}

const disclosure = () => screen.getByRole('button', { name: 'Files' });
// The list the disclosure names: a hidden element has no accessible name to be found by.
function filesList(): HTMLElement {
  const list = document.getElementById(disclosure().getAttribute('aria-controls') ?? '');
  if (list === null) throw new Error('The disclosure names no element.');
  return list;
}

describe('GroupRow (#214)', () => {
  it('arrives collapsed: its disclosure names the list it hides, and no file is drawn', () => {
    const files = [aFile(), queued()];
    render(drawn({ files }));

    expect(screen.getByText('Python course')).toHaveAttribute('title', 'Python course');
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
    expect(screen.getByText('1 of 3 done')).toHaveClass('sr-only');
  });

  it('draws its failed files’ count in the colour of a failure, and the rest in the quiet one', () => {
    render(drawn({ files: [aFile(), failed(), failed()] }));

    expect(screen.getByText('2 failed')).toHaveClass('text-destructive');
    expect(screen.getByText('2 failed').closest('p')).toHaveClass('text-muted-foreground');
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

  it('draws its files expanded, in their order, each with its own actions', async () => {
    const rows = rowActions();
    const files = [completed(), aFile(), queued()];
    render(drawn({ files, expanded: true, rows }));

    expect(disclosure()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('list', { name: 'Files of Python course' })).toBe(filesList());
    const items = within(filesList()).getAllByRole('listitem');
    expect(items.map((item) => within(item).getByTitle(/\.mp4$/).textContent)).toEqual(
      files.map((file) => file.fileName),
    );
    expect(items[0]).not.toHaveClass('bg-surface');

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
    expect(remove).not.toHaveClass('bg-destructive');

    await userEvent.click(remove);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(
      COURSE.id,
      files.map((file) => file.id),
    );
  });

  it('says how many unfinished files a removal deletes, in the colour of what cannot be undone', async () => {
    const actions = groupActions();
    const files = [completed(), aFile(), failed()];
    render(drawn({ files, actions }));
    const remove = screen.getByRole('button', { name: 'Remove' });

    await userEvent.click(remove);
    expect(remove).toHaveTextContent('Delete 2 unfinished');
    expect(remove).toHaveClass('bg-destructive');

    await userEvent.click(remove);
    expect(actions.remove).toHaveBeenCalledExactlyOnceWith(
      COURSE.id,
      files.map((file) => file.id),
    );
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
    render(drawn({ files: [aFile(), queued()], expanded: true, onToggle }));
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
});
