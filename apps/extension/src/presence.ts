import { API_PREFIX } from '@scia/contracts/endpoint';
import { checkPairing, origin, SendOutcome } from './scia-client.ts';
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

// The last thing asked or known of Scia: whatever is older draws nothing.
let latest = 0;

// The icon is grey while Scia is closed (#742). One not paired, or refused, is not told so: its
// popup says what to do.
export async function showPresence(outcome: SendOutcome): Promise<void> {
  // Nothing was asked of Scia.
  if (outcome === SendOutcome.Unsupported) return;
  latest += 1;
  const mine = latest;
  if (outcome !== SendOutcome.Unreachable) {
    await chrome.action.setIcon({
      path: Object.fromEntries(SIZES.map((size) => [size, icon(size)])),
    });
    await chrome.action.setTitle({ title: 'Scia' });
    return;
  }
  const drawn = await Promise.all(SIZES.map(async (size) => [size, await greyed(size)] as const));
  // Scia answered while the grey one was being drawn.
  if (mine !== latest) return;
  await chrome.action.setIcon({ imageData: Object.fromEntries(drawn) });
  await chrome.action.setTitle({ title: 'Scia is closed' });
}

async function inTime(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ANSWER_LIMIT_MS) });
}

export async function askScia(): Promise<SendOutcome> {
  return checkPairing(await loadSettings(), inTime);
}

// Whether Scia listens there. Asked with no token, which another program on the port would be given
// again and again: Scia refuses such an ask with a 401.
export async function sciaAnswers(port: number): Promise<boolean> {
  try {
    return (await inTime(`${origin(port)}${API_PREFIX}/extension/check`)).status === 401;
  } catch {
    return false;
  }
}

export async function lookForScia(): Promise<void> {
  latest += 1;
  const mine = latest;
  const { token, port } = await loadSettings();
  const closed = token !== '' && !(await sciaAnswers(port));
  if (mine === latest) await showPresence(closed ? SendOutcome.Unreachable : SendOutcome.Sent);
}
