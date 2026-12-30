import {
  API_PREFIX,
  downloadSchema,
  IntegrationId,
  magnetSchema,
  SERVICE_NAME,
} from '@scia/contracts';
import { LOCALE } from '@scia/contracts/locale';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';

// Hands the links read on the clipboard to the engine, which adds those it knows, ready
// (docs/adr/0012). Answers the ids of those it added, in the list's order. Rejects when the engine refuses, answers something
// else, or says nothing within `limitMs`.
export async function offerToEngine(
  links: readonly string[],
  engine: EngineAccess,
  limitMs: number,
): Promise<string[]> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/downloads/offered`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.apiToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ urls: links }),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine did not take the links.');
  const { data } = z.object({ data: z.array(downloadSchema) }).parse(await response.json());
  return data.map((download) => download.id);
}

// Hands the magnets read on the clipboard to the engine, which sends them to the connected
// service at once, or leaves them out with none (#139; docs/adr/0017). Answers how many it sent.
export async function offerMagnetsToEngine(
  magnets: readonly string[],
  engine: EngineAccess,
  limitMs: number,
): Promise<number> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/magnets/offered`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.apiToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ magnets }),
    signal: AbortSignal.timeout(limitMs),
  });
  // A refusal has no list of magnets: it rejects here as an answer it cannot read.
  return z.object({ data: z.array(magnetSchema) }).parse(await response.json()).data.length;
}

export interface OfferedNotice {
  readonly title: string;
  readonly body: string;
}

// What the system shows when links were added while the person is not looking at the list (the
// owner, #128). The fact first; the rows are in the list, each with its Start.
export function offeredNotice(added: number): OfferedNotice {
  const links = added === 1 ? 'link' : 'links';
  return { title: `Added ${added.toLocaleString(LOCALE)} ${links}, ready to start`, body: '' };
}

// What the system shows when copied magnets were added while the person is not looking at the list
// (#139): they do not wait for a Start; their rows say "Sending to AllDebrid…", and the upload can
// still be refused, so the notice says they are on their way, not that they arrived.
export function sentNotice(sent: number): OfferedNotice {
  const magnets = sent === 1 ? 'magnet' : 'magnets';
  return {
    title: `Added ${sent.toLocaleString(LOCALE)} ${magnets}, sending to ${SERVICE_NAME[IntegrationId.AllDebrid]}`,
    body: '',
  };
}
