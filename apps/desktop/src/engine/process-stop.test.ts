import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopWithin } from './process-stop.ts';

const LIMIT_MS = 5000;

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
    const stopped = stopWithin(process, LIMIT_MS, { warn });

    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    exit();
    await stopped;
    await vi.advanceTimersByTimeAsync(LIMIT_MS);

    expect(calls).toEqual(['ask']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('kills a process still running at the limit, says so with the limit, and ends when it exits', async () => {
    const { calls, exit, process } = child();
    const warn = vi.fn();
    let ended = false;
    void stopWithin(process, LIMIT_MS, { warn }).then(() => {
      ended = true;
    });

    await vi.advanceTimersByTimeAsync(LIMIT_MS - 1);
    expect(calls).toEqual(['ask']);
    await vi.advanceTimersByTimeAsync(1);

    expect(calls).toEqual(['ask', 'kill']);
    expect(warn).toHaveBeenCalledWith('engine_stop_limit_passed', { limitMs: LIMIT_MS });
    expect(ended).toBe(false);
    exit();
    await vi.waitFor(() => {
      expect(ended).toBe(true);
    });
  });
});
