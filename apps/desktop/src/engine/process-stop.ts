export interface Stoppable {
  readonly exited: Promise<unknown>;
  ask(): void;
  kill(): void;
}

export interface StopLog {
  warn(message: string, details?: object): void;
}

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
