import { join } from 'node:path';
import { API_PREFIX, downloadSchema, groupFolderSchema } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';

// An id is the engine's own (a UUID): anything else never reaches a request's path.
const ID = /^[\w-]{1,64}$/;

// Where a finished download is on disk, asked of the engine by id. The page names a download;
// it never gives main a path to open. Rejects when the engine says nothing within `limitMs`.
export async function completedDownloadPath(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
): Promise<string> {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Not a download id.');
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/downloads/${id}`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not know this download.');
  const download = z.object({ data: downloadSchema }).parse(await response.json()).data;
  if (download.status !== DownloadStatus.Completed) {
    throw new Error('Only a finished download has a file to show.');
  }
  return join(download.directory, download.fileName);
}

// Where a group's files are, asked of the engine by the group's id: the page names a group, never
// a path. Rejects when the engine says nothing within `limitMs`.
export async function groupFolderPath(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
): Promise<string> {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('Not a group id.');
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/groups/${id}/folder`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not know this group.');
  return z.object({ data: groupFolderSchema }).parse(await response.json()).data.directory;
}
