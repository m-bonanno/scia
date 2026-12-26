import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ClipboardWatchDeps } from './engine/clipboard-watch.ts';

export type Clipboard = Pick<ClipboardWatchDeps, 'read' | 'holdsText' | 'every'>;

// A line for each text copied: in base64, so that a text is one line, or empty for what is no plain
// text, as the HTML of a picture copied from a page, and for a text its program never hands over.
// wl-paste says nothing of a picture alone.
const EACH_COPY =
  'wl-paste --list-types 2>/dev/null | grep -q \'^text/plain\' && t=$(timeout 5 base64 -w 0) || t=; echo "$t"';
// `setpriv` has the system end the watch with Scia, also with a Scia that is killed.
const WATCH = ['--pdeathsig', 'TERM', '--', 'wl-paste', '--type', 'text', '--watch', 'sh', '-c'];
// What they need, and nothing else of main's: an AppImage points programs at its own libraries.
const ENVIRONMENT = ['PATH', 'XDG_RUNTIME_DIR', 'WAYLAND_DISPLAY'] as const;
// A watch that runs and has said nothing by then watches a clipboard with no text on it.
const FIRST_LINE_LIMIT_MS = 2000;

interface Turn {
  readonly copied: string[];
  // The first line has come, the watch has ended, or its time has passed.
  readonly started: Promise<void>;
  ended: boolean;
}

// Wayland hands an app the clipboard only while it has the keyboard, and Electron does not speak
// the protocol made for the programs that need it at any time: wl-paste does (#583, docs/adr/0012).
// Without the protocol its watch ends at once, where its other calls would take the keyboard for a
// moment to read: those run from inside a watch alone.
export function waylandClipboard(options: {
  // Read where wl-paste cannot: no protocol on this desktop, or no wl-paste.
  readonly electron: Clipboard;
  readonly hasKeyboard: () => boolean;
  readonly log: { info(message: string, details: object): void };
  readonly firstLineLimitMs?: number;
}): Clipboard {
  const { electron, hasKeyboard, log, firstLineLimitMs = FIRST_LINE_LIMIT_MS } = options;
  let turn: Turn = { copied: [], started: Promise.resolve(), ended: true };

  return {
    every(ms, run) {
      const watch = spawn('setpriv', [...WATCH, EACH_COPY], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: Object.fromEntries(ENVIRONMENT.map((name) => [name, process.env[name]])),
      });
      let stopped = false;
      let refusal = '';
      watch.stderr.on('data', (chunk: Buffer) => {
        refusal = chunk.toString();
      });
      const begun: Turn = {
        copied: [],
        ended: false,
        started: new Promise((started) => {
          setTimeout(started, firstLineLimitMs);
          createInterface({ input: watch.stdout }).on('line', (line) => {
            if (line !== '') begun.copied.push(Buffer.from(line, 'base64').toString());
            started();
          });
          const end = (reason: string) => {
            // A program that is not there is an error, then a close.
            if (begun.ended) return;
            begun.ended = true;
            started();
            if (!stopped) log.info('clipboard_read_by_electron', { reason });
          };
          watch.on('error', (error) => {
            end(error.message);
          });
          watch.on('close', (code, signal) => {
            const [said = ''] = refusal.split('\n');
            end(said === '' ? `wl-paste ended: ${String(code ?? signal)}` : said);
          });
        }),
      };
      turn = begun;
      const cancel = electron.every(ms, run);
      return () => {
        stopped = true;
        cancel();
        watch.kill();
      };
    },

    async holdsText() {
      const asked = turn;
      await asked.started;
      if (!asked.ended) return asked.copied.length > 0;
      // Without the keyboard Electron says of any clipboard that it holds no text.
      if (!hasKeyboard()) throw new Error('Only the app with the keyboard is told what is copied.');
      return electron.holdsText();
    },

    async read() {
      return turn.copied.shift() ?? (turn.ended ? electron.read() : '');
    },
  };
}
