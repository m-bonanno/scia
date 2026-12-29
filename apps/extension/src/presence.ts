import { checkPairing, type Fetch, SendOutcome } from './scia-client.ts';
import { loadSettings } from './storage.ts';

const SIZES = [16, 32] as const;
const icon = (size: number): string => `icons/${String(size)}x${String(size)}.png`;

// Alive and silent is as good as closed: nothing sent now would arrive.
const ANSWER_LIMIT_MS = 2000;

async function greyed(size: number): Promise<ImageData> {
  const response = await fetch(chrome.runtime.getURL(icon(size)));
  const picture = await createImageBitmap(await response.blob());
  const drawing = new OffscreenCanvas(size, size).getContext('2d');
  if (drawing === null) throw new Error('No canvas to draw the icon on.');
  drawing.filter = 'grayscale(1) opacity(0.5)';
  drawing.drawImage(picture, 0, 0, size, size);
  return drawing.getImageData(0, 0, size, size);
}

let drawings = 0;

// The icon is grey while Scia is closed (#742). One not paired, or refused, is not told so: its
// popup says what to do.
export async function showPresence(outcome: SendOutcome): Promise<void> {
  // Nothing was asked of Scia.
  if (outcome === SendOutcome.Unsupported) return;
  drawings += 1;
  const mine = drawings;
  if (outcome !== SendOutcome.Unreachable) {
    await chrome.action.setIcon({
      path: Object.fromEntries(SIZES.map((size) => [size, icon(size)])),
    });
    await chrome.action.setTitle({ title: 'Scia' });
    return;
  }
  const drawn = await Promise.all(SIZES.map(async (size) => [size, await greyed(size)] as const));
  // Scia answered while the grey one was being drawn.
  if (mine !== drawings) return;
  await chrome.action.setIcon({ imageData: Object.fromEntries(drawn) });
  await chrome.action.setTitle({ title: 'Scia is closed' });
}

export async function askScia(): Promise<SendOutcome> {
  const signal = AbortSignal.timeout(ANSWER_LIMIT_MS);
  const inTime: Fetch = (url, init) => fetch(url, { ...init, signal });
  return checkPairing(await loadSettings(), inTime);
}

let latest = 0;

// Asked whenever the person may be about to look at the icon: of two asks, the later one is drawn.
export async function lookForScia(): Promise<void> {
  latest += 1;
  const mine = latest;
  const outcome = await askScia();
  if (mine === latest) await showPresence(outcome);
}
