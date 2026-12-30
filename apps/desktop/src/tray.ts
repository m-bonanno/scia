import { AllCommand } from '@scia/core';
import { Menu, nativeImage, Tray } from 'electron';
import { errorLine } from './engine/failure-code.ts';
import { PointerTooltip } from './engine/pointer-tooltip.ts';
import { TrayCommand, trayMenu, trayTooltip } from './engine/tray-presentation.ts';

export interface TrayLog {
  warn(message: string, details: object): void;
}

export interface SystemTrayOptions {
  readonly iconPath: string;
  readonly onOpen: () => void;
  readonly onQuit: () => void;
  // "Pause all" or "Resume all", whichever the menu had.
  readonly onAll: (command: AllCommand) => void;
  // Read when the pointer reaches the icon, so the tooltip is true when it appears.
  readonly tooltip: () => Promise<string>;
  readonly log: TrayLog;
}

export interface SystemTray {
  // What the menu offers to do to every download, or nothing.
  offer(all: AllCommand | undefined): void;
  destroy(): void;
}

// The icon in the system tray, or undefined when it cannot be made. That is not a way to know
// whether the desktop draws it: on a Linux desktop without a tray the object exists and shows
// nowhere, and Electron does not say. A close asks the session bus (engine/tray-host.ts).
export function createSystemTray(options: SystemTrayOptions): SystemTray | undefined {
  try {
    const icon = nativeImage.createFromPath(options.iconPath);
    if (icon.isEmpty()) throw new Error(`No tray icon at ${options.iconPath}`);
    const tray = new Tray(icon);
    const run: Readonly<Record<TrayCommand | AllCommand, () => void>> = {
      [TrayCommand.Open]: options.onOpen,
      [TrayCommand.Quit]: options.onQuit,
      [AllCommand.Pause]: () => {
        options.onAll(AllCommand.Pause);
      },
      [AllCommand.Resume]: () => {
        options.onAll(AllCommand.Resume);
      },
    };
    const say = (text: string) => {
      if (!tray.isDestroyed()) tray.setToolTip(text);
    };
    say(trayTooltip(undefined));
    const draw = (all: AllCommand | undefined) => {
      tray.setContextMenu(
        Menu.buildFromTemplate(
          trayMenu(all).map((entry) =>
            entry === 'separator'
              ? { type: 'separator' as const }
              : { label: entry.label, click: run[entry.command] },
          ),
        ),
      );
    };
    let offered: AllCommand | undefined;
    draw(offered);
    tray.on('click', options.onOpen);
    // The tooltip counts only while the pointer is on the icon, when the count was just read
    // (engine/pointer-tooltip.ts). Linux has neither event, and keeps the plain name.
    const pointer = new PointerTooltip({
      plain: trayTooltip(undefined),
      read: options.tooltip,
      say,
    });
    tray.on('mouse-enter', () => {
      pointer.entered();
    });
    tray.on('mouse-leave', () => {
      pointer.left();
    });
    // The returned object keeps the tray alive: an unreferenced Tray is collected, and its icon
    // disappears a few minutes after the start.
    return {
      // Only when it changes: a menu given anew closes the one a person has open.
      offer: (all) => {
        if (all === offered || tray.isDestroyed()) return;
        offered = all;
        draw(all);
      },
      destroy: () => {
        if (!tray.isDestroyed()) tray.destroy();
      },
    };
  } catch (error) {
    options.log.warn('tray_unavailable', { error: errorLine(error) });
    return undefined;
  }
}
