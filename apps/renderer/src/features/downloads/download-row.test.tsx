import { DownloadFailure, DownloadStatus, FileKind } from '@scia/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DownloadRow, type RowActions } from './download-row.tsx';
import * as statusLines from './status-line.ts';
import { aDownload } from '@/test/a-download.ts';
import { aPlace } from '@/test/a-place.ts';

// As it is, and counted: a row asks for its line once each time it is drawn.
vi.mock('./status-line.ts', { spy: true });

const PLACE = aPlace('download:d1');
const FILE = aPlace('download:d1', { level: 2 });

function actions(overrides: Partial<RowActions> = {}): RowActions {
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

describe('DownloadRow', () => {
  it('offers to report a failed download, and no other', async () => {
    const row = actions();
    const failed = aDownload({ status: DownloadStatus.Failed, failure: DownloadFailure.Network });
    const { rerender } = render(<DownloadRow place={PLACE} download={failed} actions={row} />);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Report a problem' }));
    expect(row.reportProblem).toHaveBeenCalledExactlyOnceWith('d1');

    rerender(<DownloadRow place={PLACE} download={aDownload()} actions={row} />);
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
    // A page in a plain browser has no main to ask.
    const alone = actions({ reportProblem: undefined });
    rerender(<DownloadRow place={PLACE} download={failed} actions={alone} />);
    expect(screen.queryByRole('button', { name: 'Report a problem' })).toBeNull();
  });

  it("has a folder's icon for a link that is a file host's folder (#915)", () => {
    const ready = aDownload({ status: DownloadStatus.Ready, folder: true });
    const { container, rerender } = render(
      <DownloadRow place={PLACE} download={ready} actions={actions()} />,
    );
    expect(container.querySelector('.lucide-folder-open')).toBeInTheDocument();

    rerender(
      <DownloadRow place={PLACE} download={{ ...ready, folder: false }} actions={actions()} />,
    );
    expect(container.querySelector('.lucide-folder-open')).not.toBeInTheDocument();
  });

  it('shows the file, its progress and the pause of a running download', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aDownload()} actions={row} />);

    expect(screen.getByText('film.mkv')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));

    expect(row.pause).toHaveBeenCalledWith('d1');
  });

  it('is a row of the tree grid, named by its name and its line, at the place it is given', () => {
    const rowRef = vi.fn(() => undefined);
    const { rerender } = render(
      <DownloadRow
        place={aPlace('download:d1', { position: 2, of: 5, rowRef })}
        download={aDownload()}
        actions={actions()}
      />,
    );
    const row = screen.getByRole('row', { name: /^film\.mkv \S/ });

    expect(row).toHaveAttribute('data-row', 'download:d1');
    expect(row).toHaveAttribute('aria-level', '1');
    expect(row).toHaveAttribute('aria-posinset', '2');
    expect(row).toHaveAttribute('aria-setsize', '5');
    expect(row).toHaveAttribute('tabindex', '-1');
    // Its buttons are its cell's, not its name.
    expect(row).not.toHaveAccessibleName(/Pause/);
    expect(within(row).getByRole('gridcell')).toContainElement(
      screen.getByRole('button', { name: 'Pause' }),
    );
    expect(rowRef).toHaveBeenCalledWith(row);

    rerender(
      <DownloadRow
        place={aPlace('download:d1', { position: 2, of: 5, tabStop: true, rowRef })}
        download={aDownload()}
        actions={actions()}
      />,
    );
    expect(row).toHaveAttribute('tabindex', '0');
  });

  // The engine sends the whole list again four times a second, most of it as it was.
  it('is not drawn again for the same download at the same place', () => {
    const drawn = vi.mocked(statusLines.statusLine);
    const row = actions();
    const rowOf = (downloadedBytes: number, at = PLACE, by = row) => (
      <DownloadRow place={{ ...at }} download={aDownload({ downloadedBytes })} actions={by} />
    );
    const selected = { ...PLACE, selected: 'all' } as const;
    const { rerender } = render(rowOf(4));
    drawn.mockClear();

    rerender(rowOf(4));
    expect(drawn).not.toHaveBeenCalled();

    rerender(rowOf(5));
    expect(drawn).toHaveBeenCalledTimes(1);
    rerender(rowOf(5, selected));
    expect(drawn).toHaveBeenCalledTimes(2);
    rerender(rowOf(5, selected, actions()));
    expect(drawn).toHaveBeenCalledTimes(3);
  });

  it('drops its card ground inside a group, and keeps everything else', async () => {
    const row = actions();
    render(<DownloadRow place={FILE} download={aDownload()} actions={row} />);
    const item = screen.getByRole('row');

    expect(item).toHaveAttribute('aria-level', '2');
    expect(item).toHaveAttribute('data-surface-has-color', 'false');
    expect(item).not.toHaveClass('arrives');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(row.pause).toHaveBeenCalledWith('d1');
  });

  it('offers to resume a paused download and to retry a failed one', async () => {
    const row = actions();
    const { rerender } = render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Paused })}
        actions={row}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));

    rerender(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Failed })}
        actions={row}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(row.resume).toHaveBeenCalledTimes(2);
  });

  it('says that a link opened a web page, and offers Retry (#851)', () => {
    const failed = aDownload({
      status: DownloadStatus.Failed,
      failure: DownloadFailure.WebPage,
    });
    render(<DownloadRow place={PLACE} download={failed} actions={actions()} />);

    expect(
      screen.getByText(
        'This link opened a web page, not the file. Open the link in your browser to see why.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
  });

  it('offers a ready link its Start and its removal, at one press each, and nothing else', async () => {
    const row = actions();
    const ready = aDownload({ status: DownloadStatus.Ready, totalBytes: null, downloadedBytes: 0 });
    render(<DownloadRow place={PLACE} download={ready} actions={row} />);

    expect(screen.getByText('Ready')).toHaveAttribute('data-text-tone', 'muted');
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Start', 'Remove from list']);
    // Its bar is empty and still: nothing has started.
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('data-indeterminate');

    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(row.start).toHaveBeenCalledExactlyOnceWith('d1');

    // Nothing is on the disk yet: the row goes at the first press, asking nothing.
    screen.getByRole('button', { name: 'Remove from list' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(row.remove).toHaveBeenCalledExactlyOnceWith('d1');
  });

  it('offers a queued download "Start now" before its "Pause", at one press however repeated (#492)', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Queued })}
        actions={row}
      />,
    );

    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Start now', 'Pause', 'Cancel and delete']);
    const startNow = screen.getByRole('button', { name: 'Start now' });
    fireEvent.click(startNow, { detail: 1 });
    fireEvent.click(startNow, { detail: 2 });
    expect(row.startNow).toHaveBeenCalledExactlyOnceWith('d1');
    expect(row.pause).not.toHaveBeenCalled();
  });

  it.each([
    DownloadStatus.Ready,
    DownloadStatus.Downloading,
    DownloadStatus.Paused,
    DownloadStatus.Failed,
    DownloadStatus.Completed,
  ])('offers no "Start now" to a download %s', (status) => {
    render(<DownloadRow place={PLACE} download={aDownload({ status })} actions={actions()} />);

    expect(screen.queryByRole('button', { name: 'Start now' })).not.toBeInTheDocument();
  });

  it('offers "Start now" to a queued file of a group too', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={FILE}
        download={aDownload({ status: DownloadStatus.Queued })}
        actions={row}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Start now' }));
    expect(row.startNow).toHaveBeenCalledWith('d1');
  });

  it('hands the focus to its row, never to "Pause", when the download starts under "Start now"', () => {
    const { rerender } = render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Queued })}
        actions={actions()}
      />,
    );
    screen.getByRole('button', { name: 'Start now' }).focus();

    rerender(<DownloadRow place={PLACE} download={aDownload()} actions={actions()} />);

    expect(screen.getByRole('row')).toHaveFocus();
  });

  it('starts a ready link once at a double click, and pauses nothing with its second click', () => {
    const row = actions();
    const ready = aDownload({ status: DownloadStatus.Ready, totalBytes: null, downloadedBytes: 0 });
    const { rerender } = render(<DownloadRow place={PLACE} download={ready} actions={row} />);
    const start = screen.getByRole('button', { name: 'Start' });

    fireEvent.click(start, { detail: 1 });
    // The list says it started before the second click of the same double click lands.
    rerender(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Queued })}
        actions={row}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }), { detail: 2 });

    expect(row.start).toHaveBeenCalledOnce();
    expect(row.pause).not.toHaveBeenCalled();
  });

  it('keeps the focus on the main action of a row whose state its press changed', async () => {
    const row = actions();
    const { rerender } = render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Ready, totalBytes: null, downloadedBytes: 0 })}
        actions={row}
      />,
    );
    screen.getByRole('button', { name: 'Start' }).focus();
    await userEvent.keyboard('{Enter}');

    for (const [status, name] of [
      [DownloadStatus.Queued, 'Pause'],
      [DownloadStatus.Paused, 'Resume'],
      [DownloadStatus.Failed, 'Retry'],
    ] as const) {
      rerender(<DownloadRow place={PLACE} download={aDownload({ status })} actions={row} />);
      expect(screen.getByRole('button', { name })).toHaveFocus();
    }
  });

  it('hands the focus to its row when the download completes under its focused "Pause" (#335)', () => {
    const { rerender } = render(
      <DownloadRow place={PLACE} download={aDownload()} actions={actions()} />,
    );
    screen.getByRole('button', { name: 'Pause' }).focus();

    rerender(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={actions()}
      />,
    );

    expect(screen.getByRole('row')).toHaveFocus();
  });

  describe('keeps a focus that was not on its main action as that action leaves', () => {
    const completing = (focus: () => void, field = false) => {
      const drawn = (status: DownloadStatus, withField: boolean) => (
        <>
          {withField && <input aria-label="Field" autoFocus />}
          <DownloadRow place={PLACE} download={aDownload({ status })} actions={actions()} />
        </>
      );
      const { rerender } = render(drawn(DownloadStatus.Downloading, false));
      focus();
      rerender(drawn(DownloadStatus.Completed, field));
    };

    it('on another of its buttons', () => {
      completing(() => {
        screen.getByRole('button', { name: 'Cancel and delete' }).focus();
      });

      expect(screen.getByRole('button', { name: 'Remove from list' })).toHaveFocus();
    });

    it('on nothing', () => {
      completing(() => {
        screen.getByRole('button', { name: 'Pause' }).blur();
      });

      expect(document.body).toHaveFocus();
    });

    it('on what took it in the same change', () => {
      completing(() => {
        screen.getByRole('button', { name: 'Pause' }).focus();
      }, true);

      expect(screen.getByRole('textbox', { name: 'Field' })).toHaveFocus();
    });
  });

  it('starts a ready link once at Enter held down', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Ready, totalBytes: null, downloadedBytes: 0 })}
        actions={row}
      />,
    );
    screen.getByRole('button', { name: 'Start' }).focus();

    await userEvent.keyboard('{Enter>5/}');

    expect(row.start).toHaveBeenCalledOnce();
  });

  it('shows the name its page gives, as text, in its own direction (#285)', () => {
    const title = 'A <b>trip</b> & <img src=x onerror=alert(1)>';
    const { container } = render(
      <DownloadRow
        place={PLACE}
        download={aDownload({
          url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          fileName: 'watch',
          kind: FileKind.Other,
          title,
          status: DownloadStatus.Ready,
          totalBytes: null,
        })}
        actions={actions()}
      />,
    );
    const name = screen.getByText(title);
    // Its tooltip says the whole of it where it is cut.
    expect(name).toHaveAttribute('data-tip', '');
    // A title comes in any script: its own direction decides where it begins and where it is cut.
    expect(name).toHaveAttribute('dir', 'auto');
    // Markup a site writes is text: no element of its own.
    expect(container.querySelector('b, img')).toBeNull();
    // Its Start is there whatever the title.
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('shows the whole sentence of a failure, remedy included, where a running line is cut', () => {
    const failed = aDownload({
      status: DownloadStatus.Failed,
      failure: DownloadFailure.HttpStatus,
      failureStatus: 404,
      via: 'alldebrid',
    });
    const { rerender } = render(
      <DownloadRow place={PLACE} download={failed} actions={actions()} />,
    );

    const failure = screen.getByText(/^The link AllDebrid gave no longer works/);
    expect(failure).not.toHaveAttribute('data-tip');
    expect(failure).toHaveAttribute('data-text-tone', 'danger');

    rerender(<DownloadRow place={PLACE} download={aDownload()} actions={actions()} />);
    // Cut where it ends, its tooltip saying the whole of it.
    expect(screen.getByText(/MB\/s/)).toHaveAttribute('data-tip', '');
  });

  it('wraps the line of a paused download that will restart from the beginning, and no other paused one', () => {
    const paused = { status: DownloadStatus.Paused, downloadedBytes: 420_000_000 };
    const { rerender } = render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ ...paused, resumable: false })}
        actions={actions()}
      />,
    );
    const warning = screen.getByText(/will restart from the beginning/);
    expect(warning).not.toHaveAttribute('data-tip');

    rerender(
      <DownloadRow
        place={PLACE}
        download={aDownload({ ...paused, resumable: true })}
        actions={actions()}
      />,
    );
    expect(screen.getByText(/^Paused/)).toHaveAttribute('data-tip', '');
  });

  it.each([DownloadStatus.Queued, DownloadStatus.Paused, DownloadStatus.Failed])(
    'takes a %s download with nothing downloaded off the list at one press (#536)',
    async (status) => {
      const row = actions();
      const { rerender } = render(
        <DownloadRow
          place={PLACE}
          download={aDownload({ status, downloadedBytes: 0 })}
          actions={row}
        />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
      expect(row.remove).toHaveBeenCalledExactlyOnceWith('d1');

      rerender(<DownloadRow place={PLACE} download={aDownload({ status })} actions={row} />);
      expect(screen.getByRole('button', { name: 'Cancel and delete' })).toBeInTheDocument();
    },
  );

  it('asks of a running download even before its first byte, which may land under the press (#536)', async () => {
    const row = actions();
    render(
      <DownloadRow place={PLACE} download={aDownload({ downloadedBytes: 0 })} actions={row} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel and delete' }));
    expect(row.remove).not.toHaveBeenCalled();
  });

  it('asks once more before throwing away unfinished bytes', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aDownload()} actions={row} />);

    await userEvent.click(screen.getByRole('button', { name: 'Cancel and delete' }));
    expect(row.remove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

    expect(row.remove).toHaveBeenCalledWith('d1');
  });

  it('takes a finished download off the list at once and shows where the file is', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );

    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove from list' }));

    expect(row.reveal).toHaveBeenCalledWith('d1');
    expect(row.remove).toHaveBeenCalledWith('d1');
  });

  it('does not offer the folder or the file where there is no desktop shell to open them', () => {
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={actions({ reveal: undefined, open: undefined })}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Show in folder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
  });

  it('opens a finished file from a button, by pointer or by keyboard', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    screen.getByRole('button', { name: 'Open' }).focus();
    await userEvent.keyboard('{Enter}');

    expect(row.open).toHaveBeenCalledTimes(2);
    expect(row.open).toHaveBeenLastCalledWith('d1');
  });

  it('opens the file once, wherever on the row it is double-clicked', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );

    await userEvent.dblClick(screen.getByText('film.mkv'));
    expect(row.open).toHaveBeenCalledTimes(1);
    // The shortcut is a press of the button: the focus goes where the press went.
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();

    await userEvent.dblClick(screen.getByRole('button', { name: 'Open' }));
    expect(row.open).toHaveBeenCalledTimes(2);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Show in folder' }));
    expect(row.open).toHaveBeenCalledTimes(2);
  });

  const aProgram = () =>
    aDownload({ status: DownloadStatus.Completed, kind: FileKind.Program, fileName: 'setup.exe' });

  it('asks once more before running a program, in place', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aProgram()} actions={row} />);

    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(row.open).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));

    expect(row.open).toHaveBeenCalledExactlyOnceWith('d1');
  });

  it('takes a double click on a program\'s row as one press of its "Open": it asks, and waits', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aProgram()} actions={row} />);

    await userEvent.dblClick(screen.getByText('setup.exe'));

    expect(row.open).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
  });

  // "Run" is wider than "Open": it grows over the strip beside it, where the double click
  // that made it ask may have been. A third press of that burst lands on it, saying it is the
  // third — of a burst the button saw none of.
  it('does not answer the question with a later press of the burst that asked it', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aProgram()} actions={row} />);

    await userEvent.dblClick(screen.getByText('setup.exe'));
    fireEvent.click(screen.getByRole('button', { name: 'Run' }), { detail: 3 });

    expect(row.open).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument();
  });

  it('does not run a program on a double click on its button', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aProgram()} actions={row} />);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Open' }));

    expect(row.open).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument();
  });

  it('runs a program from the keyboard at the second press of Enter, never at one held down', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aProgram()} actions={row} />);
    screen.getByRole('button', { name: 'Open' }).focus();

    await userEvent.keyboard('{Enter>5/}');
    expect(row.open).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(row.open).toHaveBeenCalledExactlyOnceWith('d1');
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('does not throw unfinished bytes away on a double click, or at a key held down', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aDownload()} actions={row} />);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Cancel and delete' }));
    expect(row.remove).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();

    await userEvent.click(screen.getByText('film.mkv'));
    screen.getByRole('button', { name: 'Cancel and delete' }).focus();
    await userEvent.keyboard('{Enter>5/}');
    expect(row.remove).not.toHaveBeenCalled();
  });

  it('opens a file once at a key held down', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );
    screen.getByRole('button', { name: 'Open' }).focus();

    await userEvent.keyboard('{Enter>5/}');

    expect(row.open).toHaveBeenCalledTimes(1);
  });

  it('opens a finished file once at Enter on its row, however long it is held (#442)', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );
    screen.getByRole('row').focus();

    await userEvent.keyboard('{Enter>5/}');

    expect(row.open).toHaveBeenCalledExactlyOnceWith('d1');
  });

  it('asks before running a program at Enter on its row, and runs nothing (#442)', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed, kind: FileKind.Program })}
        actions={row}
      />,
    );
    screen.getByRole('row').focus();

    await userEvent.keyboard('{Enter}');

    expect(screen.getByRole('button', { name: 'Run' })).toHaveFocus();
    expect(row.open).not.toHaveBeenCalled();
  });

  it('has nothing to open before the file is whole', async () => {
    const row = actions();
    render(<DownloadRow place={PLACE} download={aDownload()} actions={row} />);

    await userEvent.dblClick(screen.getByText('film.mkv'));

    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
    expect(row.open).not.toHaveBeenCalled();
  });

  it('offers a finished file a trash that asks first, and sends the row at the second press', async () => {
    const row = actions();
    render(
      <DownloadRow
        place={PLACE}
        download={aDownload({ status: DownloadStatus.Completed })}
        actions={row}
      />,
    );
    const trash = screen.getByRole('button', { name: 'Move to trash' });

    await userEvent.click(trash);
    expect(trash).toHaveAccessibleName('Move file to trash');
    expect(row.trash).not.toHaveBeenCalled();
    await userEvent.click(trash);

    expect(row.trash).toHaveBeenCalledExactlyOnceWith('d1');
  });

  it('offers no trash for a download with no finished file', () => {
    render(<DownloadRow place={PLACE} download={aDownload()} actions={actions()} />);

    expect(screen.queryByRole('button', { name: 'Move to trash' })).not.toBeInTheDocument();
  });
});
