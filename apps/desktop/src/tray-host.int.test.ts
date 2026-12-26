import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askTrayHost } from './tray-host.ts';

const run = promisify(execFile);
// Node itself stands for a gdbus that answers: it is on every system the specs run on.
const NODE = process.execPath;

describe('askTrayHost', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('answers what the command printed', async () => {
    expect(
      await askTrayHost({ command: NODE, args: ['-e', "process.stdout.write('(<true>,)')"] }),
    ).toBe('(<true>,)');
  });

  it('rejects, as failed, when the command fails', async () => {
    await expect(
      askTrayHost({ command: NODE, args: ['-e', 'process.exit(1)'] }),
    ).rejects.toMatchObject({ noAnswer: 'failed' });
  });

  it('rejects, as no_gdbus, when there is no such command', async () => {
    await expect(askTrayHost({ command: 'scia-no-such-gdbus' })).rejects.toMatchObject({
      noAnswer: 'no_gdbus',
    });
  });

  it('rejects within its limit when the command does not answer', async () => {
    const started = performance.now();

    await expect(
      askTrayHost({ command: NODE, args: ['-e', 'setTimeout(() => {}, 10_000)'], limitMs: 200 }),
    ).rejects.toMatchObject({ noAnswer: 'too_late' });
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  // The limit is the adapter's, not the command's: one that ignores SIGTERM is ended all the same,
  // within TRAY_HOST_LIMIT_MS (one second) and its kill.
  it('rejects within its own limit a command that ignores the ask to end', async () => {
    const started = performance.now();

    await expect(
      askTrayHost({
        command: NODE,
        args: ['-e', "process.on('SIGTERM', () => {}); setTimeout(() => {}, 10_000)"],
      }),
    ).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  // What finds the bus reaches gdbus; nothing else of main's does.
  it("gives the command the bus's variables, PATH and HOME, and nothing else of main's", async () => {
    vi.stubEnv('SCIA_SECRET_OF_MAIN', 'not for gdbus');
    vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', 'unix:path=/run/user/1000/bus');
    vi.stubEnv('XDG_RUNTIME_DIR', '/run/user/1000');
    const read = [
      'SCIA_SECRET_OF_MAIN',
      'DBUS_SESSION_BUS_ADDRESS',
      'XDG_RUNTIME_DIR',
      'PATH',
      'HOME',
    ];

    const answer = await askTrayHost({
      command: NODE,
      args: [
        '-e',
        `process.stdout.write(JSON.stringify(${JSON.stringify(read)}.map((name) => process.env[name] ?? null)))`,
      ],
    });

    expect(JSON.parse(answer)).toEqual([
      null,
      'unix:path=/run/user/1000/bus',
      '/run/user/1000',
      process.env.PATH ?? null,
      process.env.HOME ?? null,
    ]);
  });

  // A session bus of the spec's own with no StatusNotifierWatcher on it, as a desktop that draws
  // no tray has: gdbus is answered ServiceUnknown, and the ask rejects.
  it.runIf(process.platform === 'linux')(
    'rejects on a session bus where no tray host is registered (Linux, which has gdbus and dbus-daemon)',
    async () => {
      const { stdout } = await run('dbus-daemon', [
        '--session',
        '--print-address=1',
        '--print-pid=1',
        '--fork',
        '--nopidfile',
      ]);
      const [address, pid] = stdout.trim().split('\n');
      try {
        vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', address);

        // gdbus's own words, in the rejection's cause: the bus has no watcher.
        await expect(askTrayHost()).rejects.toMatchObject({
          noAnswer: 'no_watcher',
          cause: { message: expect.stringMatching(/ServiceUnknown|not provided/) as unknown },
        });
      } finally {
        process.kill(Number(pid));
      }
    },
  );

  // A bus address that leads nowhere, as a session started with no bus has.
  it.runIf(process.platform === 'linux')(
    'rejects, as no_bus, when gdbus cannot reach the session bus (Linux, which has gdbus)',
    async () => {
      vi.stubEnv('DBUS_SESSION_BUS_ADDRESS', 'unix:path=/nonexistent/scia-no-bus');

      await expect(askTrayHost()).rejects.toMatchObject({ noAnswer: 'no_bus' });
    },
  );
});
