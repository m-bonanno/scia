import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX, downloadsRemovedSchema, trashPlanSchema } from '@scia/contracts';
import type { TrashAnswer } from '@scia/contracts/bridge';
import type { z } from 'zod';
import { isFile, isFolder } from './download-location.ts';
import type { EngineAccess } from './engine-access.ts';

// An id is the engine's own (a UUID): anything else never reaches a request's body.
const ID = /^[\w-]{1,64}$/;

async function ask<T>(
  engine: EngineAccess,
  limitMs: number,
  path: string,
  body: unknown,
  answer: z.ZodType<T>,
): Promise<T> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.apiToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not answer the trash request.');
  return answer.parse(await response.json().then((json) => (json as { data: unknown }).data));
}

// A folder holding nothing but folders: a file, a link or anything else in it keeps it.
async function holdsOnlyFolders(path: string): Promise<boolean> {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (!entry.isDirectory()) return false;
    if (!(await holdsOnlyFolders(join(path, entry.name)))) return false;
  }
  return true;
}

// Main moves what the engine named to the system's trash, and only that: a file is checked on the
// disk before it goes, and a folder goes only when it holds no file (#491). The rows whose files
// left, or were gone, are then removed by the engine; a row whose file the trash refused stays.
export async function trashDownloads(
  ids: unknown,
  engine: EngineAccess,
  limitMs: number,
  trash: (path: string) => Promise<void>,
): Promise<TrashAnswer> {
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    !ids.every((id) => typeof id === 'string' && ID.test(id))
  ) {
    throw new Error('Not a download id.');
  }
  const plan = await ask(engine, limitMs, '/downloads/trash', { ids }, trashPlanSchema);

  const refused = new Set<string>();
  for (const file of plan.files) {
    if (!(await isFile(file.path))) continue;
    try {
      await trash(file.path);
    } catch {
      refused.add(file.id);
    }
  }
  for (const folder of plan.folders) {
    if (!(await isFolder(folder)) || !(await holdsOnlyFolders(folder))) continue;
    try {
      await trash(folder);
    } catch {
      // A folder the trash refuses stays as it is: nothing on the list is in it.
    }
  }

  const leaving = [...new Set(ids as string[])].filter((id) => !refused.has(id));
  const removed =
    leaving.length === 0
      ? 0
      : (await ask(engine, limitMs, '/downloads/remove', { ids: leaving }, downloadsRemovedSchema))
          .count;
  return { removed, refused: refused.size };
}
