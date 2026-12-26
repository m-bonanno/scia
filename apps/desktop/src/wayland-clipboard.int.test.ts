import { execFileSync, spawn } from 'node:child_process';
import { appendFile, chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { waylandClipboard } from './wayland-clipboard.ts';

// wl-paste as wl-clipboard 2.2.1 behaved in a COSMIC of its own, its clipboard a folder: its watch
// runs the command at the start and at each change, with the text it holds, and never for a picture
// alone; asked for the types with no watch running, it opens a window.
const WL_PASTE = `#!/bin/sh
cd "$XDG_RUNTIME_DIR"
give() {
  if [ ! -s types ]; then
    [ -e older ] || sh -c "$1" < /dev/null
  elif grep -q '^text/' types; then
    if [ -e hangs ]; then sh -c "$1" 0<> never; else sh -c "$1" < text; fi
  fi
}
case "$*" in
  '--type text --watch sh -c '*)
    if [ -e no-protocol ]; then
      echo 'Watch mode requires a compositor that supports the wlroots data-control protocol' >&2
      exit 1
    fi
    exec 3<> changes
    echo $$ > watch
    give "$6"
    while read -r _ <&3; do give "$6"; echo >> given; done ;;
  '--list-types')
    [ -e watch ] || touch window-opened
    if [ ! -s types ]; then echo 'Nothing is copied' >&2; exit 1; fi
    cat types ;;
  *) echo "Not a call Scia makes: $*" >&2; exit 2 ;;
esac
`;
// The five seconds a text has to come, made a moment.
const TIMEOUT = `#!/bin/sh
shift
exec /usr/bin/timeout 0.2 "$@"
`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe.runIf(process.platform === 'linux')('the clipboard of a Wayland desktop', () => {
  let folder = '';

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'scia-clipboard-'));
    for (const [name, script] of Object.entries({ 'wl-paste': WL_PASTE, timeout: TIMEOUT })) {
      await writeFile(join(folder, name), script);
      await chmod(join(folder, name), 0o755);
    }
    execFileSync('mkfifo', [join(folder, 'changes'), join(folder, 'never')]);
    vi.stubEnv('PATH', `${folder}${delimiter}${process.env.PATH ?? ''}`);
    // One of the few names the watch is given: the stand-in finds its clipboard there.
    vi.stubEnv('XDG_RUNTIME_DIR', folder);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  });

  const PLAIN = ['text/plain', 'text/plain;charset=utf-8', 'UTF8_STRING'];
  const flag = (name: string) => writeFile(join(folder, name), '');
  const put = async (types: readonly string[], text = '') => {
    await writeFile(join(folder, 'types'), types.map((type) => `${type}\n`).join(''));
    await writeFile(join(folder, 'text'), text);
  };
  const copy = async (types: readonly string[], text = '') => {
    await put(types, text);
    await appendFile(join(folder, 'changes'), '\n');
  };
  const handedOver = (count: number) =>
    vi.waitFor(async () => {
      expect(await readFile(join(folder, 'given'), 'utf8')).toBe('\n'.repeat(count));
    });
  const watchPid = () =>
    vi.waitFor(async () => {
      const pid = Number(await readFile(join(folder, 'watch'), 'utf8'));
      expect(pid).toBeGreaterThan(0);
      return pid;
    });

  function aClipboard(options: { hasKeyboard?: () => boolean } = {}) {
    const logged: string[] = [];
    const beats: string[] = [];
    const clipboard = waylandClipboard({
      electron: {
        read: async () => "Electron's text",
        holdsText: async () => true,
        every: (ms) => {
          beats.push(`every ${String(ms)}`);
          return () => {
            beats.push('cancelled');
          };
        },
      },
      hasKeyboard: options.hasKeyboard ?? (() => true),
      firstLineLimitMs: 400,
      log: {
        info: (message, details) => logged.push(`${message} ${JSON.stringify(details)}`),
      },
    });
    const turnOn = () => {
      const cancel = clipboard.every(1000, () => undefined);
      onTestFinished(cancel);
      return cancel;
    };
    return { clipboard, turnOn, cancel: turnOn(), logged, beats };
  }
  const next = (clipboard: { read: () => Promise<string> }, text: string) =>
    vi.waitFor(async () => {
      expect(await clipboard.read()).toBe(text);
    });

  it('reads the text there at the start, then each text copied, once', async () => {
    await put(PLAIN, 'there before');
    const { clipboard } = aClipboard();

    expect(await clipboard.holdsText()).toBe(true);
    expect(await clipboard.read()).toBe('there before');
    expect(await clipboard.read()).toBe('');

    await copy(PLAIN, 'https://example.com/é.zip\nand a second line\n');
    await next(clipboard, 'https://example.com/é.zip\nand a second line\n');
    expect(await clipboard.read()).toBe('');
  });

  it('keeps two texts copied before the next beat, in their order, and nothing of a clear between', async () => {
    const { clipboard } = aClipboard();
    await clipboard.holdsText();
    await clipboard.read();

    await copy(PLAIN, 'https://example.com/one.zip');
    await handedOver(1);
    await copy([]);
    await handedOver(2);
    await copy(['text/plain;charset=utf-8'], 'https://example.com/two.zip');
    await handedOver(3);

    expect(await clipboard.read()).toBe('https://example.com/one.zip');
    expect(await clipboard.read()).toBe('https://example.com/two.zip');
  });

  it.each([
    ['nothing', []],
    ['a picture', ['image/png']],
    ['a picture of a page, which offers its HTML too', ['text/html', 'image/png']],
    ['files', ['text/uri-list', 'x-special/gnome-copied-files']],
  ])('reads no text with %s there', async (_name, types) => {
    await put(types, 'https://example.com/not-copied.zip');
    const { clipboard, logged } = aClipboard();

    expect(await clipboard.holdsText()).toBe(false);
    expect(await clipboard.read()).toBe('');
    expect(logged).toEqual([]);
  });

  it('waits no longer than its time for an older wl-paste, which says nothing of an empty clipboard', async () => {
    await flag('older');
    const { clipboard } = aClipboard();

    expect(await clipboard.holdsText()).toBe(false);
    await copy(PLAIN, 'https://example.com/first.zip');
    await next(clipboard, 'https://example.com/first.zip');
  });

  it('gives up on a text its program never hands over, and reads the next', async () => {
    await flag('hangs');
    await put(PLAIN, 'never comes');
    const { clipboard } = aClipboard();
    expect(await clipboard.holdsText()).toBe(false);

    await rm(join(folder, 'hangs'));
    await copy(PLAIN, 'https://example.com/a.zip');
    await next(clipboard, 'https://example.com/a.zip');
  });

  it('leaves the reading to Electron where the desktop has no protocol, and opens no window', async () => {
    await flag('no-protocol');
    await put(PLAIN, 'https://example.com/a.zip');
    const { clipboard, logged } = aClipboard();

    expect(await clipboard.holdsText()).toBe(true);
    expect(await clipboard.read()).toBe("Electron's text");
    expect(await readdir(folder)).not.toContain('window-opened');
    expect(logged).toEqual([
      'clipboard_read_by_electron {"reason":"Watch mode requires a compositor that supports the wlroots data-control protocol"}',
    ]);
  });

  it.each([
    ['wl-paste', () => rm(join(folder, 'wl-paste')), () => '/usr/bin'],
    ['setpriv', () => rm(join(folder, 'wl-paste')), () => folder],
  ])('leaves the reading to Electron without %s', async (_name, remove, path) => {
    await remove();
    // A wl-paste of this computer is none of the spec's.
    vi.stubEnv('PATH', path());
    vi.stubEnv('WAYLAND_DISPLAY', 'none-of-this-computer');
    const { clipboard, logged } = aClipboard();

    expect(await clipboard.holdsText()).toBe(true);
    expect(await clipboard.read()).toBe("Electron's text");
    expect(logged).toHaveLength(1);
  });

  it('does not believe Electron on what is there while Scia has no keyboard', async () => {
    await flag('no-protocol');
    let keyboard = false;
    const { clipboard } = aClipboard({ hasKeyboard: () => keyboard });

    await expect(clipboard.holdsText()).rejects.toThrow();
    keyboard = true;
    expect(await clipboard.holdsText()).toBe(true);
  });

  it('ends its watch and the beat when it is turned off, and says nothing of it', async () => {
    const { clipboard, cancel, logged, beats } = aClipboard();
    await clipboard.holdsText();
    const watch = await watchPid();
    expect(alive(watch)).toBe(true);
    expect(beats).toEqual(['every 1000']);

    cancel();

    await vi.waitFor(() => {
      expect(alive(watch)).toBe(false);
    });
    expect(beats).toEqual(['every 1000', 'cancelled']);
    expect(logged).toEqual([]);
  });

  it('starts anew when it is turned off and on at once', async () => {
    await put(PLAIN, 'there before');
    const { clipboard, cancel, turnOn, logged } = aClipboard();
    const first = await watchPid();

    cancel();
    turnOn();
    await vi.waitFor(() => {
      expect(alive(first)).toBe(false);
    });

    expect(await clipboard.holdsText()).toBe(true);
    expect(await clipboard.read()).toBe('there before');
    expect(await clipboard.read()).toBe('');
    expect(logged).toEqual([]);
  });

  it('leaves no watch behind when Scia is killed', async () => {
    const module = JSON.stringify(new URL('./wayland-clipboard.ts', import.meta.url).href);
    const scia = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { waylandClipboard } = await import(${module});
         const electron = { every: (ms, run) => setInterval(run, ms) };
         waylandClipboard({ electron, hasKeyboard: () => true, log: console }).every(1000, () => {});`,
      ],
      { stdio: 'ignore' },
    );
    onTestFinished(() => void scia.kill('SIGKILL'));
    const watch = await watchPid();

    scia.kill('SIGKILL');

    await vi.waitFor(() => {
      expect(alive(watch)).toBe(false);
    });
  });
});
