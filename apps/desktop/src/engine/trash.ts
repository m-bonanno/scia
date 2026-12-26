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

// Only the empty subfolders Scia made for its downloads: a file, or a folder a person made, keeps it.
async function holdsOnlyScia(path: string, subfolders: ReadonlySet<string>): Promise<boolean> {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const entryPath = join(path, entry.name);
    if (!entry.isDirectory() || !subfolders.has(entryPath)) return false;
    if (!(await holdsOnlyScia(entryPath, subfolders))) return false;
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

  // Each item answers for itself: a file that cannot be checked or sent keeps its row, and what
  // already left the disk still leaves the list.
  const refused = new Set<string>();
  for (const file of plan.files) {
    try {
      if (await isFile(file.path)) await trash(file.path);
    } catch {
      refused.add(file.id);
    }
  }
  for (const folder of plan.folders) {
    try {
      if (
        (await isFolder(folder.path)) &&
        (await holdsOnlyScia(folder.path, new Set(folder.subfolders)))
      ) {
        await trash(folder.path);
      }
    } catch {
      // A folder that cannot be read or sent stays as it is: nothing on the list is in it.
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
