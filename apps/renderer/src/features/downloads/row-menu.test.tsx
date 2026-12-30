import { DownloadStatus } from '@scia/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { folderName, useRowMenu } from './row-menu.tsx';
import { formatLimit } from '@/lib/format.ts';
import { aDownload } from '@/test/a-download.ts';

const ready = aDownload({
  id: 'a',
  status: DownloadStatus.Ready,
  downloadedBytes: 0,
  directory: '/home/me/Films',
});

function List({
  download = ready,
  chooseFolder,
  limitSpeed = vi.fn(),
}: {
  readonly download?: typeof ready;
  readonly chooseFolder?: ((id: string) => void) | undefined;
  readonly limitSpeed?: (id: string, limit: number | null) => void;
}): ReactNode {
  const { onContextMenu, menu } = useRowMenu([download], { chooseFolder, limitSpeed });
  return (
    <>
      <div role="treegrid" onContextMenu={onContextMenu}>
        <div role="row" tabIndex={0} data-row="download:a">
          film.mkv
        </div>
      </div>
      {menu}
    </>
  );
}

describe('the menu of a download’s row (#39)', () => {
  it('offers another folder, says the one it has, and gives the focus back to the row', async () => {
    const chooseFolder = vi.fn();
    render(<List chooseFolder={chooseFolder} />);
    screen.getByRole('row').focus();
    fireEvent.contextMenu(screen.getByRole('row'));

    const item = await screen.findByRole('menuitem', { name: /Save in…/ });
    expect(item).toHaveTextContent('Films');
    await userEvent.click(item);

    expect(chooseFolder).toHaveBeenCalledExactlyOnceWith('a');
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
      expect(screen.getByRole('row')).toHaveFocus();
    });
  });

  it.each([
    { what: 'one that has begun', download: { ...ready, downloadedBytes: 1 } },
    { what: 'one that runs', download: { ...ready, status: DownloadStatus.Downloading } },
    { what: 'a file of a group', download: { ...ready, group: 'g' } },
    { what: 'one in a browser tab', download: ready, chooseFolder: undefined },
  ])('offers no folder for $what', async ({ download, ...rest }) => {
    render(<List download={download} chooseFolder={vi.fn()} {...rest} />);
    fireEvent.contextMenu(screen.getByRole('row'));

    expect(await screen.findByRole('menuitem', { name: 'Speed limit' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: /Save in/ })).toBeNull();
  });

  it('limits the speed of one, from the same values as Settings, the one it has checked (#42)', async () => {
    const limitSpeed = vi.fn();
    const running = {
      ...ready,
      status: DownloadStatus.Downloading,
      speedLimitBytesPerSecond: 3000,
    };
    const { rerender } = render(<List download={running} limitSpeed={limitSpeed} />);
    const choose = async (name: string) => {
      fireEvent.contextMenu(screen.getByRole('row'));
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Speed limit' }));
      await userEvent.click(await screen.findByRole('menuitemradio', { name }));
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
        expect(screen.getByRole('row')).toHaveFocus();
      });
    };

    fireEvent.contextMenu(screen.getByRole('row'));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Speed limit' }));
    const values = await screen.findAllByRole('menuitemradio');
    expect(values.filter((value) => value.getAttribute('aria-checked') === 'true')).toEqual([
      screen.getByRole('menuitemradio', { name: formatLimit(3000) }),
    ]);
    await userEvent.keyboard('{Escape}{Escape}');

    await choose(formatLimit(1024 * 1024));
    expect(limitSpeed).toHaveBeenLastCalledWith('a', 1024 * 1024);
    rerender(
      <List
        download={{ ...running, speedLimitBytesPerSecond: 1024 * 1024 }}
        limitSpeed={limitSpeed}
      />,
    );
    await choose('No limit');
    expect(limitSpeed).toHaveBeenLastCalledWith('a', null);
  });

  it('chooses no limit for an Enter held down since the menu (#42)', async () => {
    const limitSpeed = vi.fn();
    render(
      <List download={{ ...ready, speedLimitBytesPerSecond: 3000 }} limitSpeed={limitSpeed} />,
    );
    fireEvent.contextMenu(screen.getByRole('row'));
    const trigger = await screen.findByRole('menuitem', { name: 'Speed limit' });
    trigger.focus();

    fireEvent.keyDown(trigger, { key: 'Enter' });
    const none = await screen.findByRole('menuitemradio', { name: 'No limit' });
    await waitFor(() => {
      expect(none).toHaveFocus();
    });
    fireEvent.keyDown(none, { key: 'Enter', repeat: true });
    fireEvent.keyUp(none, { key: 'Enter' });
    expect(limitSpeed).not.toHaveBeenCalled();

    fireEvent.keyDown(none, { key: 'Enter' });
    expect(limitSpeed).toHaveBeenCalledExactlyOnceWith('a', null);
  });

  it('closes when its download begins, the focus back on the row', async () => {
    const { rerender } = render(<List chooseFolder={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('row'));
    await screen.findByRole('menu');

    rerender(
      <List download={{ ...ready, status: DownloadStatus.Downloading }} chooseFolder={vi.fn()} />,
    );
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
      expect(screen.getByRole('row')).toHaveFocus();
    });
  });

  it('is not there for a finished download, and closes for good when one finishes', async () => {
    const { rerender } = render(<List />);
    fireEvent.contextMenu(screen.getByRole('row'));
    await screen.findByRole('menu');

    rerender(<List download={{ ...ready, status: DownloadStatus.Completed }} />);
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    rerender(<List />);
    expect(screen.queryByRole('menu')).toBeNull();
    rerender(<List download={{ ...ready, status: DownloadStatus.Completed }} />);
    fireEvent.contextMenu(screen.getByRole('row'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it.each([
    ['/home/me/Films', 'Films'],
    ['C:\\Users\\me\\Films\\', 'Films'],
    ['D:\\', 'D:'],
    ['/', '/'],
  ])('names %s "%s"', (directory, name) => {
    expect(folderName(directory)).toBe(name);
  });
});
