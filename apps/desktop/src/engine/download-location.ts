import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX, type Download, downloadSchema, groupFolderSchema } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';

// An id is the engine's own (a UUID): anything else never reaches a request's path.
const ID = /^[\w-]{1,64}$/;
export function isDownloadId(id: unknown): id is string {
  return typeof id === 'string' && ID.test(id);
}

// Rejects when the engine says nothing within `limitMs`.
export async function downloadOf(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
): Promise<Download> {
  if (!isDownloadId(id)) throw new Error('Not a download id.');
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/downloads/${id}`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not know this download.');
  return z.object({ data: downloadSchema }).parse(await response.json()).data;
}

// Where a finished download is on disk, asked of the engine by id. The page names a download;
// it never gives main a path to open.
export async function completedDownloadPath(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
): Promise<string> {
  const download = await downloadOf(id, engine, limitMs);
  if (download.status !== DownloadStatus.Completed) {
    throw new Error('Only a finished download has a file to show.');
  }
  return join(download.directory, download.fileName);
}

// The file "Open" opens. Asked of the disk first: on Linux the system does not say that a file is
// gone, and the person would see nothing happen (#581).
export async function fileToOpen(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
  file: (path: string) => Promise<boolean>,
): Promise<string> {
  const path = await completedDownloadPath(id, engine, limitMs);
  if (!(await file(path))) throw new Error('The file is gone.');
  return path;
}

export async function isFolder(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isDirectory(),
    () => false,
  );
}

// The downloaded update main shows by hand is shown only while it is a file on the disk (#455).
export async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (found) => found.isFile(),
    () => false,
  );
}

// Where a group's files are, asked of the engine by the group's id: the page names a group, never
// a path. Rejects when the engine says nothing within `limitMs`, and for what is not a folder now:
// a file that took the folder's name is never run by "Open folder".
export async function groupFolderPath(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
  folder: (path: string) => Promise<boolean> = isFolder,
): Promise<string> {
  if (!isDownloadId(id)) throw new Error('Not a group id.');
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/groups/${id}/folder`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not know this group.');
  const { directory } = z.object({ data: groupFolderSchema }).parse(await response.json()).data;
  if (!(await folder(directory))) throw new Error('The group’s folder is not a folder.');
  return directory;
}
