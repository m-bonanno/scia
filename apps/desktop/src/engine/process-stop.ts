export interface Stoppable {
  readonly exited: Promise<unknown>;
  ask(): void;
  kill(): void;
}

export interface StopLog {
  warn(message: string, details?: object): void;
}

// A process that does not stop when asked is killed at the limit, and the log says so: a kill
// leaves the engine's state at its last checkpoint, and without the line the log could not tell
// it from a stop that lost the state (#428).
export async function stopWithin(process: Stoppable, limitMs: number, log: StopLog): Promise<void> {
  const limit = setTimeout(() => {
    log.warn('engine_stop_limit_passed', { limitMs });
    process.kill();
  }, limitMs);
  process.ask();
  await process.exited;
  clearTimeout(limit);
}
