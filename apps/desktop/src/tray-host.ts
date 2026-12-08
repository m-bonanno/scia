import { execFile } from 'node:child_process';
import {
  TRAY_HOST_LIMIT_MS,
  TRAY_HOST_QUERY,
  TrayHostUnanswered,
  unansweredBecause,
} from './engine/tray-host.ts';

// What gdbus needs to find the session bus, and nothing else of main's: a whitelist, as the
// engine's environment is (engine/server-env.ts).
const BUS_ENVIRONMENT = ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'PATH', 'HOME'] as const;

// Asks the session bus, through gdbus (part of GLib, on every desktop that draws a GTK window),
// whether a StatusNotifier host is registered (engine/tray-host.ts reads the answer). Rejects when
// gdbus is missing, fails — no bus, no watcher on it — or has not answered within the limit, with
// the code of which.
export function askTrayHost({
  command = 'gdbus',
  args = TRAY_HOST_QUERY,
  limitMs = TRAY_HOST_LIMIT_MS,
}: {
  command?: string;
  args?: readonly string[];
  limitMs?: number;
} = {}): Promise<string> {
  const env = Object.fromEntries(
    BUS_ENVIRONMENT.flatMap((name) => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );
  return new Promise((answer, fail) => {
    // SIGKILL: the limit is the adapter's, whatever the command does with an ask to end.
    execFile(
      command,
      [...args],
      { timeout: limitMs, killSignal: 'SIGKILL', env },
      (error, stdout, stderr) => {
        if (error === null) answer(stdout);
        else
          fail(new TrayHostUnanswered(unansweredBecause({ ...error, stderr }), { cause: error }));
      },
    );
  });
}
