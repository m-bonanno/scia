export interface Stoppable {
  readonly exited: Promise<unknown>;
  ask(): void;
  kill(): void;
}

export interface StopLog {
  warn(message: string, details?: object): void;
}

// An engine that does not stop when asked is stopped; one that has not ended this long after its
// kill is no longer waited for. With OUTPUT_END_LIMIT_MS, inside the 15 s the installer gives Scia
// to close (SCIA_CLOSE_LIMIT_MS, build/installer.nsh).
export const STOP_LIMIT_MS = 5000;
export const EXIT_LIMIT_MS = 5000;

export interface StopLimits {
  // How long a process asked to stop has before it is killed.
  readonly askMs: number;
  // How long a killed process has to end before it is no longer waited for.
  readonly exitMs: number;
}

// A process that does not stop when asked is killed at the limit, and the log says so: a kill can
// leave the engine's state at its last checkpoint, and without the line the log could not tell
// it from a stop that lost the state (#428). A killed process ends when the system lets it — one
// ended 3.5 s after its kill — so the wait for it has a limit of its own. Answers whether the
// process ended.
export async function stopWithin(
  process: Stoppable,
  limits: StopLimits,
  log: StopLog,
): Promise<boolean> {
  process.ask();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const given = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      log.warn('engine_stop_limit_passed', { limitMs: limits.askMs });
      process.kill();
      timer = setTimeout(() => {
        log.warn('engine_exit_limit_passed', { limitMs: limits.exitMs });
        resolve(false);
      }, limits.exitMs);
    }, limits.askMs);
  });
  const exited = await Promise.race([process.exited.then(() => true as const), given]);
  clearTimeout(timer);
  return exited;
}

export interface Reading extends Stoppable {
  hasExited(): boolean;
  // The end of what the process wrote, read after its exit (process-end.ts).
  readonly ended: Promise<unknown>;
}

// The stop a quit awaits: the process stopped within its limits, then its output read to its end —
// which comes after the exit, and so is not waited for when the process was given up on.
export async function stopAndRead(
  process: Reading,
  limits: StopLimits,
  log: StopLog,
): Promise<void> {
  if (!process.hasExited() && !(await stopWithin(process, limits, log))) return;
  await process.ended;
}
