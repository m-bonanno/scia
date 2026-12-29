import { ApiErrorCode, TORRENT_MOST_BYTES } from '@scia/contracts';
import { useEffect } from 'react';
import { api, ApiError } from '@/lib/api.ts';
import { bridge } from '@/lib/bridge.ts';

const EXTENSION = '.torrent';

type Refused = typeof ApiErrorCode.NotATorrent | typeof ApiErrorCode.TorrentTooLarge;

export interface TorrentsSent {
  readonly taken: number;
  readonly refused: Readonly<Record<Refused, number>>;
  // What stopped the rest from being sent: nothing about a file.
  readonly error: unknown;
}

const isNamedTorrent = (file: File) => file.name.toLowerCase().endsWith(EXTENSION);

// The engine reads what is in a file; what is not named as one, a folder too, is not read at all.
function refusalOf(file: File): Refused | undefined {
  if (!isNamedTorrent(file)) return ApiErrorCode.NotATorrent;
  return file.size > TORRENT_MOST_BYTES ? ApiErrorCode.TorrentTooLarge : undefined;
}

// One a request (#597): a file Scia does not take stops none of the others.
export async function sendTorrents(files: readonly File[]): Promise<TorrentsSent> {
  let taken = 0;
  const refused = { [ApiErrorCode.NotATorrent]: 0, [ApiErrorCode.TorrentTooLarge]: 0 };
  for (const file of files) {
    const refusal = refusalOf(file);
    if (refusal !== undefined) {
      refused[refusal] += 1;
      continue;
    }
    // Read here: a file that went meanwhile is the file's fault, never the engine's.
    const bytes = await file.arrayBuffer().catch(() => undefined);
    try {
      if (bytes === undefined) refused[ApiErrorCode.NotATorrent] += 1;
      else {
        await api.addTorrent(new Blob([bytes]));
        taken += 1;
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      if (code !== ApiErrorCode.NotATorrent && code !== ApiErrorCode.TorrentTooLarge) {
        return { taken, refused, error };
      }
      refused[code] += 1;
    }
  }
  return { taken, refused, error: null };
}

// Files dropped anywhere on the window. Whatever they are the page keeps them from the browser,
// which would leave the page to open one.
export function useFilesDropped(onFiles: (files: readonly File[]) => Promise<void>): void {
  useEffect(() => {
    const holdsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true;
    const onDragOver = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      // The browser puts an address dropped on a field in it only when the page left the drag to it.
      const holdsLink = event.dataTransfer?.types.includes('text/uri-list') === true;
      const isOverField =
        event.target instanceof Element && event.target.closest('input, textarea') !== null;
      if (holdsLink && isOverField) return;
      event.preventDefault();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent) => {
      if (!holdsFiles(event)) return;
      const files = [...(event.dataTransfer?.files ?? [])];
      // An image dragged from a page of the web is a file and its address: the address is meant.
      const link = event.dataTransfer?.getData('text/uri-list') ?? '';
      if (/^https?:/i.test(link) && !files.some(isNamedTorrent)) return;
      event.preventDefault();
      if (files.length > 0) void onFiles(files);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [onFiles]);
}

// What was opened with Scia from the system: main gives one an ask until none waits — whenever the
// engine is reached, as main gives each once, and each time main says that some arrived. The bytes
// of a file (#598) are given on as files, which the page then treats as dropped ones: main read no
// more of a file than tells it is too large, and nothing of one it could not read. A magnet (#777)
// is its text, which nobody read before the engine does.
export function useOpened(
  reached: boolean,
  onFiles: (files: readonly File[]) => Promise<void>,
  onMagnet: (magnet: string) => Promise<void>,
): void {
  useEffect(() => {
    const shell = bridge();
    if (shell === undefined || !reached) return undefined;
    const take = async () => {
      const files: File[] = [];
      const magnets: string[] = [];
      for (;;) {
        const next = await shell.takeOpened().catch(() => null);
        if (typeof next === 'string') magnets.push(next);
        else if (ArrayBuffer.isView(next)) {
          files.push(new File([next as Uint8Array<ArrayBuffer>], `opened${EXTENSION}`));
        } else break;
      }
      if (files.length > 0) await onFiles(files);
      // One a request: a magnet the engine does not take stops none of the others.
      for (const magnet of magnets) await onMagnet(magnet);
    };
    void take();
    return shell.onOpened(() => void take());
  }, [reached, onFiles, onMagnet]);
}

// Held while their window is open: nothing else refers to them, and one collected is never answered.
const asking = new Set<HTMLInputElement>();

// The system's own window to choose .torrent files in; none when it is closed without one. The
// input is on no page: it is only what opens that window.
export async function chooseTorrents(): Promise<readonly File[]> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = EXTENSION;
  input.multiple = true;
  asking.add(input);
  await new Promise((answered) => {
    input.addEventListener('change', answered);
    input.addEventListener('cancel', answered);
    input.click();
  });
  asking.delete(input);
  return [...(input.files ?? [])];
}
