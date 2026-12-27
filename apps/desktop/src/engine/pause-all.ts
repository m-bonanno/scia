import { API_PREFIX, rowsActedSchema } from '@scia/contracts';
import type { AllCommand } from '@scia/core';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';

// Pauses or resumes every download, as the window's own button does (#648). Answers how many it
// acted on. Rejects when the engine refuses, or says nothing within `limitMs`.
export async function actOnAll(
  command: AllCommand,
  engine: EngineAccess,
  limitMs: number,
): Promise<number> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/downloads/${command}-all`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  // A refusal has no count: it rejects here as an answer it cannot read.
  return z.object({ data: rowsActedSchema }).parse(await response.json()).data.count;
}
