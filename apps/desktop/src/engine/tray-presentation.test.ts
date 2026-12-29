import { AllCommand } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { hiddenNotice, TrayCommand, trayMenu, trayTooltip } from './tray-presentation.ts';

describe('trayTooltip', () => {
  it('is the app’s name when nothing is going on, or nothing is known', () => {
    expect(trayTooltip({ downloading: 0, queued: 0 })).toBe('Scia');
    expect(trayTooltip(undefined)).toBe('Scia');
    expect(trayTooltip(undefined, true)).toBe('Scia');
  });

  it('says that everything is paused, and what still runs because a person resumed it (#649)', () => {
    expect(trayTooltip({ downloading: 0, queued: 0 }, true)).toBe('Scia · Paused');
    expect(trayTooltip({ downloading: 1, queued: 0 }, true)).toBe('Scia · Paused · 1 downloading');
  });

  it('says how many downloads run and how many wait, as the list’s status line separates them', () => {
    expect(trayTooltip({ downloading: 2, queued: 1 })).toBe('Scia · 2 downloading · 1 queued');
    expect(trayTooltip({ downloading: 1, queued: 0 })).toBe('Scia · 1 downloading');
    expect(trayTooltip({ downloading: 0, queued: 3 })).toBe('Scia · 3 queued');
    expect(trayTooltip({ downloading: 3, queued: 1200 })).toBe(
      'Scia · 3 downloading · 1,200 queued',
    );
  });
});

describe('the tray menu', () => {
  it('opens the window first and quits last', () => {
    expect(trayMenu(undefined)).toEqual([
      { command: TrayCommand.Open, label: 'Open Scia' },
      'separator',
      { command: TrayCommand.Quit, label: 'Quit' },
    ]);
  });

  it.each([
    [AllCommand.Pause, 'Pause all'],
    [AllCommand.Resume, 'Resume all'],
  ])('has the one command the window has between the two: %s (#649)', (command, label) => {
    expect(trayMenu(command)).toEqual([
      { command: TrayCommand.Open, label: 'Open Scia' },
      'separator',
      { command, label },
      'separator',
      { command: TrayCommand.Quit, label: 'Quit' },
    ]);
  });
});

describe('the notice of a window put away', () => {
  it('says that Scia is still downloading while something runs or waits', () => {
    expect(hiddenNotice({ downloading: 1, queued: 0, awaitsResume: false }).title).toBe(
      'Scia is still downloading',
    );
    expect(hiddenNotice({ downloading: 0, queued: 1, awaitsResume: false }).title).toBe(
      'Scia is still downloading',
    );
  });

  it('says that Scia is paused when nothing does, and is said once of its own (#654)', () => {
    const paused = hiddenNotice({ downloading: 0, queued: 0, awaitsResume: true });

    expect(paused.title).toBe('Scia is paused');
    expect(paused.body).toBe(
      'Click its icon in the system tray to open it, right-click to resume or quit.',
    );
    expect(paused.id).not.toBe(hiddenNotice({ downloading: 1, queued: 0, awaitsResume: false }).id);
  });

  it('says where Scia is when the person chose the tray with nothing to download (#740)', () => {
    const idle = hiddenNotice({ downloading: 0, queued: 0, awaitsResume: false });

    expect(idle.title).toBe('Scia is in the system tray');
    expect(idle.body).toBe('Click its icon to open it, right-click to quit.');
  });
});
