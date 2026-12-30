import type { Stats } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX, type Download, downloadSchema, groupFolderSchema } from '@scia/contracts';
import { OpenAnswer } from '@scia/contracts/bridge';
import { DownloadStatus } from '@scia/core';
import { z } from 'zod';
import type { EngineAccess } from './engine-access.ts';
import { failureCode } from './failure-code.ts';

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

// Asked of the disk first: on Linux the system does not say that a file is gone, nor does a file
// manager on Windows, and the person would see nothing happen (#581, #795). `open` answers what
// refused it, or ''.
export async function openIfThere(
  path: string,
  isThere: (path: string) => Promise<boolean>,
  open: (path: string) => Promise<string>,
  log: { info(message: string, details: object): void },
): Promise<OpenAnswer> {
  const answer = !(await isThere(path))
    ? OpenAnswer.Gone
    : (await open(path)) === ''
      ? OpenAnswer.Opened
      : OpenAnswer.Refused;
  if (answer !== OpenAnswer.Opened) log.info('not_opened', { answer });
  return answer;
}

// Nothing there is an answer; a disk that does not say — a share out of reach, a folder the person
// may not read — is a rejection, never "gone".
async function statOf(path: string): Promise<Stats | undefined> {
  try {
    return await stat(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(failureCode(error))) return undefined;
    throw error;
  }
}

export async function isFolder(path: string): Promise<boolean> {
  return (await statOf(path))?.isDirectory() ?? false;
}

// The downloaded update main shows by hand is shown only while it is a file on the disk (#455).
export async function isFile(path: string): Promise<boolean> {
  return (await statOf(path))?.isFile() ?? false;
}

// Where a group's files are, asked of the engine by the group's id: the page names a group, never
// a path. Rejects when the engine says nothing within `limitMs`.
export async function groupFolderPath(
  id: unknown,
  engine: EngineAccess,
  limitMs: number,
): Promise<string> {
  if (!isDownloadId(id)) throw new Error('Not a group id.');
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/groups/${id}/folder`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine does not know this group.');
  return z.object({ data: groupFolderSchema }).parse(await response.json()).data.directory;
}
