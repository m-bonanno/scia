import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTPUT_END_LIMIT_MS } from './process-end.ts';
import {
  EXIT_LIMIT_MS as SCIA_EXIT_LIMIT_MS,
  STOP_LIMIT_MS,
  stopAndRead,
  stopWithin,
} from './process-stop.ts';

const LIMIT_MS = 5000;
const EXIT_LIMIT_MS = 3000;
const LIMITS = { askMs: LIMIT_MS, exitMs: EXIT_LIMIT_MS };

function child() {
  const calls: string[] = [];
  let exit: () => void = () => undefined;
  const exited = new Promise<void>((resolve) => {
    exit = resolve;
  });
  return {
    calls,
    exit,
    process: {
      exited,
      ask: () => calls.push('ask'),
      kill: () => calls.push('kill'),
    },
  };
}

describe('stopWithin', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks the process to stop, and neither kills it nor says anything when it ends in time', async () => {
    const { calls, exit, process } = child();
    const warn = vi.fn();
    const stopped = stopWithin(process, LIMITS, { warn });

    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    exit();
    expect(await stopped).toBe(true);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + EXIT_LIMIT_MS);

    expect(calls).toEqual(['ask']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('kills a process still running at the limit, says so with the limit, and ends when it exits', async () => {
    const { calls, exit, process } = child();
    const warn = vi.fn();
    let ended: boolean | undefined;
    void stopWithin(process, LIMITS, { warn }).then((exited) => {
      ended = exited;
    });

    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(calls).toEqual(['ask']);
    await vi.advanceTimersByTimeAsync(1);

    expect(calls).toEqual(['ask', 'kill']);
    expect(warn).toHaveBeenCalledWith('engine_stop_limit_passed', { limitMs: LIMIT_MS });
    expect(ended).toBeUndefined();
    await vi.advanceTimersByTimeAsync(EXIT_LIMIT_MS - 1);
    exit();
    // Microtasks only: vi.waitFor would move the fake clock past the second limit.
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(true);
    // The second limit goes with the exit: nothing says it passed afterwards.
    await vi.advanceTimersByTimeAsync(EXIT_LIMIT_MS);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // A killed process ends when the system lets it: a run of #428 saw one end 3.5 s after its kill.
  // The quit is bounded by Scia, not by the system: it stops waiting, says so, and answers false.
  it('stops waiting for a killed process that has not exited within the second limit, and says so', async () => {
    const { calls, process } = child();
    const warn = vi.fn();
    let ended: boolean | undefined;
    void stopWithin(process, LIMITS, { warn }).then((exited) => {
      ended = exited;
    });

    await vi.advanceTimersByTimeAsync(LIMIT_MS + EXIT_LIMIT_MS - 1);
    expect(ended).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(calls).toEqual(['ask', 'kill']);
    expect(warn).toHaveBeenLastCalledWith('engine_exit_limit_passed', { limitMs: EXIT_LIMIT_MS });
    expect(ended).toBe(false);
  });
});

// The stop main awaits at a quit: the process stopped within its limits, then what it wrote read to
// its end — which follows the exit, and so is not waited for when the process was given up on.
describe('stopAndRead', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const output = () => {
    let read: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => {
      read = resolve;
    });
    return { ended, read };
  };

  it('asks nothing of a process that has already exited, and waits for its output', async () => {
    const { calls, process } = child();
    const { ended, read } = output();
    let done = false;
    void stopAndRead({ ...process, hasExited: () => true, ended }, LIMITS, { warn: vi.fn() }).then(
      () => {
        done = true;
      },
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    read();
    await vi.advanceTimersByTimeAsync(0);

    expect(done).toBe(true);
    expect(calls).toEqual([]);
  });

  it('waits, once the process has exited, for its output to be read', async () => {
    const { exit, process } = child();
    const { ended, read } = output();
    let done = false;
    void stopAndRead({ ...process, hasExited: () => false, ended }, LIMITS, { warn: vi.fn() }).then(
      () => {
        done = true;
      },
    );

    exit();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    read();
    await vi.advanceTimersByTimeAsync(0);

    expect(done).toBe(true);
  });

  // An output's end comes after the exit, never before it: a process given up on has none.
  it('ends at its two limits when the process never exits, whatever its output', async () => {
    const { calls, process } = child();
    const { ended } = output();
    let done = false;
    void stopAndRead({ ...process, hasExited: () => false, ended }, LIMITS, { warn: vi.fn() }).then(
      () => {
        done = true;
      },
    );

    await vi.advanceTimersByTimeAsync(LIMIT_MS + EXIT_LIMIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(done).toBe(true);
    expect(calls).toEqual(['ask', 'kill']);
  });
});

// The installer gives a running Scia this long to close before it gives up on the install (#428):
// the engine's stop, its kill, the wait after it and the read of its output fit inside.
describe("the engine's limits at a quit", () => {
  const installer = readFileSync(
    join(import.meta.dirname, '..', '..', 'build', 'installer.nsh'),
    'utf8',
  );
  const closeLimitMs = Number(/^!define SCIA_CLOSE_LIMIT_MS (\d+)$/m.exec(installer)?.[1]);

  it('are five seconds to stop, five more once killed, and one to read the output', () => {
    expect([STOP_LIMIT_MS, SCIA_EXIT_LIMIT_MS, OUTPUT_END_LIMIT_MS]).toEqual([5000, 5000, 1000]);
  });

  it("fit, together, inside the installer's limit on Scia's close", () => {
    expect(closeLimitMs).toBeGreaterThan(0);
    expect(STOP_LIMIT_MS + SCIA_EXIT_LIMIT_MS + OUTPUT_END_LIMIT_MS).toBeLessThan(closeLimitMs);
  });
});
