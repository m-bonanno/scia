import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopWithin } from './process-stop.ts';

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
