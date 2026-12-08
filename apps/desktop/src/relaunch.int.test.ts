import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { until } from '@scia/server/testing/scratch.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { waiter } from './engine/relaunch.ts';
import { startDetached } from './relaunch.ts';

const NODE = process.execPath;

// The system's shell, as an AppImage restarts through it: Linux, where an AppImage runs.
describe.runIf(process.platform === 'linux')(
  'the waiter that starts an AppImage again (Linux)',
  () => {
    let folder: string;
    const held: { kill(): void }[] = [];

    beforeEach(async () => {
      folder = await mkdtemp(join(tmpdir(), 'scia-relaunch-'));
    });

    afterEach(async () => {
      for (const process of held) process.kill();
      held.length = 0;
      await rm(folder, { recursive: true, force: true });
    });

    // Stands for the Scia that ends: a process that lives `ms`, then ends.
    const scia = (ms: number) => {
      const child = spawn(NODE, ['-e', `setTimeout(() => {}, ${String(ms)})`], { stdio: 'ignore' });
      held.push(child);
      // When it ended, on the clock the stand-in for the AppImage writes too.
      const ended = new Promise<number>((done) => {
        child.once('exit', () => {
          done(Date.now());
        });
      });
      return { pid: child.pid!, ended };
    };

    // Stands for the AppImage started again: it writes, to the file it is given first, what else
    // it was given. The script is constant: the paths are arguments, as the waiter's are.
    const marker = () => join(folder, 'started.json');
    const WRITE_ARGS =
      "require('node:fs').writeFileSync(process.argv[1], JSON.stringify({ at: Date.now(), args: process.argv.slice(2) }))";
    const theAppImage = (...args: string[]) => [
      NODE,
      '-e',
      WRITE_ARGS,
      // Node reads what follows `-e` as options of its own until `--`.
      '--',
      marker(),
      ...args,
    ];

    it('starts the AppImage only once Scia has ended, with the switches it was given', async () => {
      const { pid, ended } = scia(1_500);
      const { command, args } = waiter({
        pid,
        start: theAppImage('--user-data-dir=/tmp/a profile', '--port=0'),
      });

      startDetached(command, args);

      // Nothing is started while Scia runs: read once it has run for a while, and again at its end.
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a stretch over which nothing may start
      await new Promise((done) => setTimeout(done, 500));
      expect(existsSync(marker())).toBe(false);
      const endedAt = await ended;
      await until(() => existsSync(marker()), 10_000);
      const started = JSON.parse(await readFile(marker(), 'utf8')) as {
        at: number;
        args: string[];
      };
      expect(started.at).toBeGreaterThanOrEqual(endedAt);
      expect(started.args).toEqual(['--user-data-dir=/tmp/a profile', '--port=0']);
    });

    // The limit is the one given, in seconds, counted in beats: a Scia that ends after a few beats,
    // well inside it, is started again.
    it('waits its whole limit, beat after beat, for a Scia that takes a while to end', async () => {
      const { pid, ended } = scia(2_500);
      const { command, args } = waiter({ pid, start: theAppImage(), limitS: 10 });

      startDetached(command, args);

      await ended;
      await until(() => existsSync(marker()), 10_000);
    });

    // A waiter that cannot start says so at once: the quit that follows would leave nothing to hear
    // its failure later.
    it('answers that nothing started when the waiter cannot be started', () => {
      expect(startDetached(join(folder, 'no-such-shell'), [])).toBe(false);
    });

    // Node says the failed start a turn later, as an `error` event: heard by startDetached, it is
    // never thrown — in main it would be an uncaught exception. Vitest's worker keeps a spec's
    // listener from hearing it, so a Node process of its own tries, as main runs: it exits 3 on
    // anything thrown in the turns after.
    it('throws nothing in the turns after a waiter that could not be started', async () => {
      const probe = spawn(
        NODE,
        [
          '--input-type=module',
          '-e',
          "const { startDetached } = await import(process.argv[1]); process.on('uncaughtException', () => process.exit(3)); startDetached(process.argv[2], []); setTimeout(() => process.exit(0), 300);",
          '--',
          join(import.meta.dirname, 'relaunch.ts'),
          join(folder, 'no-such-shell'),
        ],
        { stdio: 'ignore' },
      );
      const exitCode = await new Promise<number | null>((done) => {
        probe.once('exit', (code) => {
          done(code);
        });
      });

      expect(exitCode).toBe(0);
    });

    // The waiter outlives the Scia that started it: a Scia that ends by itself is not held by it
    // (`unref`), and the waiter runs in a session of its own (`detached`), its standard streams on
    // nothing of Scia's (`stdio: 'ignore'`). Read through /proc, which Linux has.
    it('starts a waiter that outlives the Scia that started it, in a session of its own, on none of its streams', async () => {
      const report = join(folder, 'waiter.json');
      // The waiter: says its session and its streams, then lives on.
      const WAITER =
        "const fs = require('node:fs'); const stat = fs.readFileSync('/proc/self/stat', 'utf8'); fs.writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, session: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[3]), streams: [0, 1, 2].map((fd) => fs.readlinkSync('/proc/self/fd/' + String(fd))) })); setTimeout(() => {}, 30_000);";
      // The stand-in for Scia: starts the waiter, then has nothing left to do.
      const standIn = spawn(
        NODE,
        [
          '--input-type=module',
          '-e',
          'const { startDetached } = await import(process.argv[1]); startDetached(process.argv[2], process.argv.slice(3));',
          '--',
          join(import.meta.dirname, 'relaunch.ts'),
          NODE,
          '-e',
          WAITER,
          '--',
          report,
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      );
      held.push(standIn);
      let standInEnded = false;
      standIn.once('exit', () => {
        standInEnded = true;
      });

      // writeFileSync makes the file before it fills it: read until it parses.
      let waiter: { pid: number; session: number; streams: string[] } | undefined;
      await until(async () => {
        try {
          waiter = JSON.parse(await readFile(report, 'utf8')) as typeof waiter;
          return true;
        } catch {
          return false;
        }
      }, 10_000);
      held.push({
        kill: () => {
          try {
            process.kill(waiter!.pid);
          } catch {
            // Already ended.
          }
        },
      });

      // Well before the waiter's 30 s: the stand-in did not wait for it.
      await until(() => standInEnded, 10_000);
      expect(() => process.kill(waiter!.pid, 0)).not.toThrow();
      expect(waiter!.session).toBe(waiter!.pid);
      expect(waiter!.streams).toEqual(['/dev/null', '/dev/null', '/dev/null']);
    }, 30_000);

    it('answers that the waiter started', () => {
      const { pid } = scia(100);
      const { command, args } = waiter({ pid, start: theAppImage(), limitS: 5 });

      expect(startDetached(command, args)).toBe(true);
    });

    // A Scia that never ends is not met by a second one.
    it('starts nothing, and ends, when Scia has not ended within its limit', async () => {
      const { pid } = scia(30_000);
      const { command, args } = waiter({ pid, start: theAppImage(), limitS: 0.5 });
      const startedAt = performance.now();
      const shell = spawn(command, args, { stdio: 'ignore' });
      const exitCode = new Promise<number | null>((done) => {
        shell.once('exit', (code) => {
          done(code);
        });
      });

      expect(await exitCode).toBe(1);
      // It gave up at its limit, not before.
      expect(performance.now() - startedAt).toBeGreaterThanOrEqual(400);
      expect(existsSync(marker())).toBe(false);
    });
  },
);
