import { API_PREFIX, type SettingsPatch, settingsSchema } from '@scia/contracts';
import type { CloseChoice, WindowClose } from '@scia/contracts/bridge';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';

// The settings as the engine keeps them, unread: each caller reads the one it needs, so that a
// setting it does not know never fails it. Rejects when the engine fails, or says nothing within
// `limitMs`.
export async function settingsOfEngine(engine: EngineAccess, limitMs: number): Promise<unknown> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/settings`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine did not say its settings.');
  return z.object({ data: z.unknown() }).parse(await response.json()).data;
}

// Whether the person follows the betas (docs/adr/0007-automatic-updates.md).
export async function betasOfEngine(engine: EngineAccess, limitMs: number): Promise<boolean> {
  const settings = await settingsOfEngine(engine, limitMs);
  return settingsSchema.pick({ betaUpdates: true }).parse(settings).betaUpdates;
}

// What the person chose that closing the window does (#740), asked where main has not heard it yet.
export async function windowCloseOfEngine(
  engine: EngineAccess,
  limitMs: number,
): Promise<WindowClose> {
  const settings = await settingsOfEngine(engine, limitMs);
  return settingsSchema.pick({ windowClose: true }).parse(settings).windowClose;
}

// Remembers what closing the window does, as the person asked in the question itself (#740).
export async function keepWindowClose(
  windowClose: CloseChoice,
  engine: EngineAccess,
  limitMs: number,
): Promise<void> {
  const kept = await engine.fetch(`${engine.origin}${API_PREFIX}/settings`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${engine.apiToken}` },
    body: JSON.stringify({ windowClose } satisfies SettingsPatch),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!kept.ok) throw new Error('The engine did not keep the choice.');
}
