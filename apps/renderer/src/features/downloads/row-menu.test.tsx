import { DownloadStatus } from '@scia/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { folderName, useRowMenu } from './row-menu.tsx';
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
}: {
  readonly download?: typeof ready;
  readonly chooseFolder: ((id: string) => void) | undefined;
}): ReactNode {
  const { onContextMenu, menu } = useRowMenu([download], { chooseFolder });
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
  ])('is not there for $what', ({ download }) => {
    render(<List download={download} chooseFolder={vi.fn()} />);

    // Not prevented: the system may show what it has.
    expect(fireEvent.contextMenu(screen.getByRole('row'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('is not there in a browser’s tab, which has no folder dialog', () => {
    render(<List chooseFolder={undefined} />);

    expect(fireEvent.contextMenu(screen.getByRole('row'))).toBe(true);
  });

  it('closes when its download begins', async () => {
    const { rerender } = render(<List chooseFolder={vi.fn()} />);
    fireEvent.contextMenu(screen.getByRole('row'));
    await screen.findByRole('menu');

    rerender(
      <List download={{ ...ready, status: DownloadStatus.Downloading }} chooseFolder={vi.fn()} />,
    );
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });
    // Back in the queue, it opens nothing by itself.
    rerender(<List chooseFolder={vi.fn()} />);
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
