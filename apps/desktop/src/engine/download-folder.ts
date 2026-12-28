import { API_PREFIX, type DownloadFolder, settingsSchema } from '@scia/contracts';
import { FolderChange } from '@scia/contracts/bridge';
import { z } from 'zod';
import { downloadOf } from './download-location.ts';
import type { EngineAccess } from './engine-access.ts';

// Shows the person the system's folder dialog, opened on the folder in use; undefined when
// they close it without choosing.
export type PickFolder = (current: string) => Promise<string | undefined>;

const REFUSED_STATUS = 400;
const BEGUN_STATUS = 409;

// Changing where new downloads go. The page asks for it and names nothing: main shows the
// dialog, and main tells the engine the folder that was chosen.
//
// It answers what became of the folder — changed, kept because the dialog was closed, or
// refused by the engine as one it cannot use — and rejects for everything that is not about
// the folder: the system's dialog failing, an engine that fails or says nothing within `limitMs`.
// The page tells the two apart, and never blames a folder nobody chose. The limit is for the
// engine's answers, never for the person, who takes the time they need in the dialog. No dialog
// opens once a quit has begun, before or after the engine's settings are read: the folder is kept.
export async function chooseDownloadFolder(
  pick: PickFolder,
  engine: EngineAccess,
  limitMs: number,
  quitting: () => boolean,
): Promise<FolderChange> {
  if (quitting()) return FolderChange.Kept;
  const read = await engine.fetch(`${engine.origin}${API_PREFIX}/settings`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!read.ok) throw new Error('The engine did not say its settings.');
  // The one setting it needs: a setting it does not know never fails it (engine-settings.ts).
  const { downloadDirectory } = z
    .object({ data: settingsSchema.pick({ downloadDirectory: true }) })
    .parse(await read.json()).data;
  if (quitting()) return FolderChange.Kept;

  return change(pick, downloadDirectory, 'settings/download-directory', engine, limitMs);
}

// The same for one download that has not begun, opened on its own folder: the page names it by id
// (#39). One that begins while the person chooses keeps its folder.
export async function chooseFolderOf(
  id: unknown,
  pick: PickFolder,
  engine: EngineAccess,
  limitMs: number,
  quitting: () => boolean,
): Promise<FolderChange> {
  if (quitting()) return FolderChange.Kept;
  const download = await downloadOf(id, engine, limitMs);
  if (quitting()) return FolderChange.Kept;
  return change(pick, download.directory, `downloads/${download.id}/directory`, engine, limitMs);
}

async function change(
  pick: PickFolder,
  current: string,
  route: string,
  engine: EngineAccess,
  limitMs: number,
): Promise<FolderChange> {
  const directory = await pick(current);
  if (directory === undefined) return FolderChange.Kept;
  const changed = await engine.fetch(`${engine.origin}${API_PREFIX}/${route}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${engine.apiToken}` },
    body: JSON.stringify({ directory } satisfies DownloadFolder),
    signal: AbortSignal.timeout(limitMs),
  });
  if (changed.status === REFUSED_STATUS) return FolderChange.Refused;
  if (changed.status === BEGUN_STATUS) return FolderChange.Begun;
  if (!changed.ok) throw new Error('The engine did not take the folder.');
  return FolderChange.Changed;
}

// One question on screen at a time: an ask that arrives while another is still open — a second
// press before the dialog shows — gets that one's answer, and opens nothing.
export function oneAtATime<Asked extends unknown[], T>(
  ask: (...asked: Asked) => Promise<T>,
): (...asked: Asked) => Promise<T> {
  let open: Promise<T> | undefined;
  return (...asked) => {
    open ??= ask(...asked).finally(() => {
      open = undefined;
    });
    return open;
  };
}
