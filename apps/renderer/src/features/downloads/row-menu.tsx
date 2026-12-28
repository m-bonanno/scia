import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { Menu } from '@viraui/react';
import { type MouseEvent, type ReactNode, useState } from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { limitOfValue, limitOptions, limitValue } from '@/lib/speed-limits.ts';
import type { RowActions } from './download-row.tsx';
import { rowKeyOf } from './row-place.ts';

const ROW = '[role="row"]';

interface Asked {
  readonly id: string;
  // The row, which takes the focus back, and where in the window the menu opens.
  readonly row: HTMLElement;
  readonly at: { readonly x: number; readonly y: number };
  // Whether its folder could still change.
  readonly folder: boolean;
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
  { chooseFolder, limitSpeed }: Pick<RowActions, 'chooseFolder' | 'limitSpeed'>,
): {
  readonly onContextMenu: (event: MouseEvent<HTMLElement>) => void;
  readonly menu: ReactNode;
} {
  const [asked, setAsked] = useState<Asked | null>(null);
  const [open, setOpen] = useState(false);
  const offered = (key: string | undefined) =>
    downloads.find(
      (each) => rowKeyOf('download', each.id) === key && each.status !== DownloadStatus.Completed,
    );
  const download = asked === null ? undefined : offered(rowKeyOf('download', asked.id));
  // One that begins, ends or leaves while its menu is open closes it for good: the choice under the
  // focus may be gone.
  const begun = asked?.folder === true && download !== undefined && !changesFolder(download);
  if (open && (download === undefined || begun)) setOpen(false);

  return {
    onContextMenu: (event) => {
      const row =
        event.target instanceof Element ? event.target.closest<HTMLElement>(ROW) : undefined;
      const found = offered(row?.dataset.row);
      if (!row || found === undefined) return;
      event.preventDefault();
      setAsked({
        id: found.id,
        row,
        at: { x: event.clientX, y: event.clientY },
        folder: changesFolder(found),
      });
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
          {download !== undefined && (
            <>
              {chooseFolder !== undefined && changesFolder(download) && (
                <Menu.Item
                  note={folderName(download.directory)}
                  onKeyDown={swallowHeldEnter}
                  onClick={() => {
                    chooseFolder(download.id);
                  }}
                >
                  Save in…
                </Menu.Item>
              )}
              <Menu.Submenu>
                <Menu.SubmenuTrigger onKeyDown={swallowHeldEnter}>Speed limit</Menu.SubmenuTrigger>
                <Menu.Popup side="inline-end">
                  <Menu.RadioGroup
                    value={limitValue(download.speedLimitBytesPerSecond)}
                    onValueChange={(value: string) => {
                      limitSpeed(download.id, limitOfValue(value));
                    }}
                  >
                    {limitOptions(download.speedLimitBytesPerSecond).map(({ value, label }) => (
                      <Menu.RadioItem
                        key={value}
                        value={value}
                        closeOnClick
                        onKeyDown={swallowHeldEnter}
                      >
                        {label}
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Submenu>
            </>
          )}
        </Menu.Popup>
      </Menu>
    ),
  };
}
