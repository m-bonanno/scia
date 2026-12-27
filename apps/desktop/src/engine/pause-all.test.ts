import { API_PREFIX } from '@scia/contracts';
import { AllCommand } from '@scia/core';
import { describe, expect, it, vi } from 'vitest';
import type { EngineAccess } from './engine-access.ts';
import { actOnAll } from './pause-all.ts';

function anEngine(answer: () => Promise<Response>) {
  const fetch = vi.fn<EngineAccess['fetch']>(answer);
  const engine: EngineAccess = { origin: 'http://127.0.0.1:47883', apiToken: 'main-token', fetch };
  return { engine, fetch };
}

describe('actOnAll (#649)', () => {
  it.each([
    [AllCommand.Pause, 'pause-all'],
    [AllCommand.Resume, 'resume-all'],
  ])("asks the engine to %s everything with main's token", async (command, route) => {
    const { engine, fetch } = anEngine(async () => Response.json({ data: { count: 3 } }));

    expect(await actOnAll(command, engine, 5000)).toBe(3);

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${engine.origin}${API_PREFIX}/downloads/${route}`);
    expect(init?.method).toBe('POST');
    expect(init?.headers.authorization).toBe('Bearer main-token');
  });

  it('rejects when the engine refuses', async () => {
    const { engine } = anEngine(async () => new Response(null, { status: 401 }));

    await expect(actOnAll(AllCommand.Pause, engine, 5000)).rejects.toThrow();
  });

  it('waits no longer than the limit', async () => {
    const { engine, fetch } = anEngine(async () => Response.json({ data: { count: 0 } }));
    fetch.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason as Error);
          });
        }),
    );

    await expect(actOnAll(AllCommand.Pause, engine, 10)).rejects.toThrow();
  });
});
