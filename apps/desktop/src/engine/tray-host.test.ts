import { describe, expect, it } from 'vitest';
import {
  TRAY_HOST_ASKED_ON,
  TRAY_HOST_LIMIT_MS,
  TRAY_HOST_QUERY,
  TrayHostUnanswered,
  trayHostShown,
  trayShown,
  unansweredBecause,
} from './tray-host.ts';

const answering = (answer: string) => {
  const asked = { count: 0 };
  return {
    asked,
    askHost: () => {
      asked.count += 1;
      return Promise.resolve(answer);
    },
  };
};

describe('trayHostShown', () => {
  // Seen on COSMIC (Wayland), 30 November 2026: a desktop with a host answers `(<true>,)`.
  it('reads a registered host from the bus as a tray shown', () => {
    expect(trayHostShown('(<true>,)')).toBe(true);
    expect(trayHostShown('(<true>,)\n')).toBe(true);
  });

  it('reads anything else as no tray', () => {
    expect(trayHostShown('(<false>,)')).toBe(false);
    expect(trayHostShown('')).toBe(false);
    expect(trayHostShown('Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown')).toBe(
      false,
    );
    expect(trayHostShown('(<true>,) (<true>,)')).toBe(false);
  });
});

// #417 and ADR 0028: a close waits one second at most for the bus.
describe('TRAY_HOST_LIMIT_MS', () => {
  it('is one second', () => {
    expect(TRAY_HOST_LIMIT_MS).toBe(1_000);
  });
});

describe('TRAY_HOST_QUERY', () => {
  it('asks the session bus whether the StatusNotifierWatcher has a host, within one second', () => {
    expect(TRAY_HOST_QUERY).toEqual([
      'call',
      '--session',
      '--timeout',
      '1',
      '--dest',
      'org.kde.StatusNotifierWatcher',
      '--object-path',
      '/StatusNotifierWatcher',
      '--method',
      'org.freedesktop.DBus.Properties.Get',
      'org.kde.StatusNotifierWatcher',
      'IsStatusNotifierHostRegistered',
    ]);
  });
});

describe('trayShown', () => {
  it('is no tray when none was made, whatever the system, and asks nothing', async () => {
    const { askHost, asked } = answering('(<true>,)');

    expect(await trayShown({ trayMade: false, platform: 'linux', askHost })).toEqual({
      shown: false,
      asked: 'not_made',
    });
    expect(await trayShown({ trayMade: false, platform: 'win32', askHost })).toEqual({
      shown: false,
      asked: 'not_made',
    });
    expect(asked.count).toBe(0);
  });

  // Windows draws every tray it makes.
  it('takes a tray made for a tray shown where the system draws every one, and asks nothing', async () => {
    const { askHost, asked } = answering('(<false>,)');

    expect(await trayShown({ trayMade: true, platform: 'win32', askHost })).toEqual({
      shown: true,
      asked: 'not_asked',
    });
    expect(asked.count).toBe(0);
  });

  it('asks the host on Linux, and shows the tray only when the bus says one is registered', async () => {
    expect(
      await trayShown({ trayMade: true, platform: 'linux', ...answering('(<true>,)') }),
    ).toEqual({ shown: true, asked: 'answered' });
    expect(
      await trayShown({ trayMade: true, platform: 'linux', ...answering('(<false>,)') }),
    ).toEqual({ shown: false, asked: 'answered' });
  });

  // The owner, 30 November 2026: cannot tell → "Esce (proposto)".
  it('is no tray on Linux when the bus does not answer, and says why by its code', async () => {
    expect(
      await trayShown({
        trayMade: true,
        platform: 'linux',
        askHost: () => Promise.reject(new TrayHostUnanswered('no_watcher')),
      }),
    ).toEqual({ shown: false, asked: 'no_answer', noAnswer: 'no_watcher' });
  });

  it('says a failure it was not told the cause of as failed', async () => {
    expect(
      await trayShown({
        trayMade: true,
        platform: 'linux',
        askHost: () => Promise.reject(new Error('no session bus')),
      }),
    ).toEqual({ shown: false, asked: 'no_answer', noAnswer: 'failed' });
  });

  it('asks only on the systems that may make a tray drawn nowhere', () => {
    expect(TRAY_HOST_ASKED_ON).toEqual(['linux']);
  });
});

// What the log says of an ask gdbus did not answer: a fixed code, never gdbus's own words.
describe('unansweredBecause', () => {
  it('is no_gdbus when there is no such program', () => {
    expect(unansweredBecause({ code: 'ENOENT' })).toBe('no_gdbus');
  });

  it('is too_late when the ask was ended at its limit', () => {
    expect(unansweredBecause({ killed: true, stderr: '' })).toBe('too_late');
  });

  it('is no_bus when gdbus could not connect to the session bus', () => {
    expect(
      unansweredBecause({
        code: 1,
        stderr: 'Error connecting: Could not connect: No such file or directory\n',
      }),
    ).toBe('no_bus');
  });

  // GLib may print a warning of its own first.
  it('is no_bus when a warning comes before the line that says so', () => {
    expect(
      unansweredBecause({
        code: 1,
        stderr:
          '(gdbus:4242): GLib-WARNING **: 12:00:00.000: a warning\nError connecting: Could not connect: No such file or directory\n',
      }),
    ).toBe('no_bus');
  });

  it('is no_watcher when the bus has no StatusNotifierWatcher', () => {
    expect(
      unansweredBecause({
        code: 1,
        stderr:
          'Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name org.kde.StatusNotifierWatcher was not provided by any .service files\n',
      }),
    ).toBe('no_watcher');
  });

  it('is failed for any other failure', () => {
    expect(unansweredBecause({ code: 1, stderr: 'Error: something else\n' })).toBe('failed');
    expect(unansweredBecause({ code: 1 })).toBe('failed');
  });
});
