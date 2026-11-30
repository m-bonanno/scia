import { describe, expect, it } from 'vitest';
import {
  TRAY_HOST_ASKED_ON,
  TRAY_HOST_LIMIT_MS,
  TRAY_HOST_QUERY,
  trayHostShown,
  trayShown,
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
  it('is no tray on Linux when the bus does not answer', async () => {
    expect(
      await trayShown({
        trayMade: true,
        platform: 'linux',
        askHost: () => Promise.reject(new Error('no session bus')),
      }),
    ).toEqual({ shown: false, asked: 'no_answer' });
  });

  it('asks only on the systems that may make a tray drawn nowhere', () => {
    expect(TRAY_HOST_ASKED_ON).toEqual(['linux']);
  });
});
