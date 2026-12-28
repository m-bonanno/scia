import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { Menu } from '@viraui/react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import type { RowActions } from './download-row.tsx';
import { rowKeyOf } from './row-place.ts';

const ROW = '[role="row"]';

interface Asked {
  readonly id: string;
  // The row, which takes the focus back, and where in the window the menu opens.
  readonly row: HTMLElement;
  readonly at: { readonly x: number; readonly y: number };
}

// A point of the window as the box a menu opens beside.
function pointAt({ x, y }: Asked['at']) {
  return { x, y, left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
}

// The last part of a path of any system, or the whole of a disk's root.
export function folderName(directory: string): string {
  return directory.split(/[\\/]/).findLast((part) => part !== '') ?? directory;
}

// Nothing of it is on the disk, and it is no group's file, which stays with the others (#39).
function changesFolder(download: Download): boolean {
  const { status, downloadedBytes, group } = download;
  const waits =
    status === DownloadStatus.Ready ||
    status === DownloadStatus.Queued ||
    status === DownloadStatus.Paused;
  return waits && downloadedBytes === 0 && group === null;
}

// The menu of a download's row, at a right click or at the keyboard's menu key: what is asked of
// one download too seldom for a button of its own.
export function useRowMenu(
  downloads: readonly Download[],
  { chooseFolder }: Pick<RowActions, 'chooseFolder'>,
): {
  readonly onContextMenu: (event: MouseEvent<HTMLElement>) => void;
  readonly menu: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [open, setOpen] = useState(false);
  const offered = (key: string | undefined) =>
    chooseFolder === undefined
      ? undefined
      : downloads.find((each) => rowKeyOf('download', each.id) === key && changesFolder(each));
  const download = asked === null ? undefined : offered(rowKeyOf('download', asked.id));
  // One that begins, or leaves, while its menu is open closes it for good.
  if (open && download === undefined) setOpen(false);

  return {
    onContextMenu: (event) => {
      const row =
        event.target instanceof Element ? event.target.closest<HTMLElement>(ROW) : undefined;
      const found = offered(row?.dataset.row);
      if (!row || found === undefined) return;
      event.preventDefault();
      setAsked({ id: found.id, row, at: { x: event.clientX, y: event.clientY } });
      setOpen(true);
    },
    menu: (
      <Menu
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={(opened) => {
          const held = document.activeElement;
          if (opened || (held !== document.body && held?.closest('[role="menu"]') === null)) return;
          asked?.row.focus();
        }}
      >
        <Menu.Popup
          align="start"
          collisionPadding={5}
          anchor={asked === null ? undefined : { getBoundingClientRect: () => pointAt(asked.at) }}
        >
          <Menu.Item
            note={download === undefined ? undefined : folderName(download.directory)}
            onKeyDown={swallowHeldEnter}
            onClick={() => {
              if (download !== undefined) chooseFolder?.(download.id);
            }}
          >
            Save in…
          </Menu.Item>
        </Menu.Popup>
      </Menu>
    ),
  };
}
