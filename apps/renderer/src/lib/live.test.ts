import { EVENTS_KEEP_ALIVE_MS, EVENTS_SILENCE_LIMIT_MS } from '@scia/contracts';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Connection, startLive, useLive } from './live.ts';

const LISTS = {
  downloads: [],
  magnets: [],
  bundles: [],
  groups: [],
  watchClipboard: false,
  windowClose: 'ask',
  connectedServices: [],
  codeConnectFailed: null,
  paused: false,
};

describe('startLive, with an engine that stops talking (#712)', () => {
  // Each opening of the stream, held as the engine holds it.
  let opened: { say: (text: string) => void; signal: AbortSignal }[];
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    opened = [];
    vi.stubGlobal('fetch', async (_url: string, { signal }: { signal: AbortSignal }) => {
      let say: (text: string) => void = () => undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          say = (text) => {
            controller.enqueue(new TextEncoder().encode(text));
          };
          signal.addEventListener('abort', () => {
            controller.error(signal.reason);
          });
        },
      });
      opened.push({ say, signal });
      return new Response(body);
    });
  });
  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const passes = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it('says it is away, and opens the stream again; never for one that only says it is there', async () => {
    stop = startLive();
    const { result } = renderHook(() => useLive());
    await passes(0);
    opened[0]!.say(`event: snapshot\ndata: ${JSON.stringify(LISTS)}\n\n`);
    await passes(0);
    expect(result.current.connection).toBe(Connection.Live);

    for (let sign = 0; sign < 5; sign += 1) {
      await passes(EVENTS_KEEP_ALIVE_MS);
      opened[0]!.say(': still here\n\n');
    }
    await passes(0);
    expect(result.current.connection).toBe(Connection.Live);

    await passes(EVENTS_SILENCE_LIMIT_MS);
    expect(result.current.connection).toBe(Connection.Offline);
    expect(opened[0]!.signal.aborted).toBe(true);

    await passes(1000);
    expect(opened).toHaveLength(2);
    opened[1]!.say(`event: snapshot\ndata: ${JSON.stringify(LISTS)}\n\n`);
    await passes(0);
    expect(result.current.connection).toBe(Connection.Live);
  });

  it('gives up an engine that never answers, and asks again', async () => {
    let asked = 0;
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => {
      asked += 1;
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('given up'));
        });
      });
    });
    stop = startLive();
    const { result } = renderHook(() => useLive());

    await passes(EVENTS_SILENCE_LIMIT_MS);
    expect(result.current.connection).toBe(Connection.Offline);
    await passes(1000);
    expect(asked).toBe(2);
  });
});
