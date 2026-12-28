import { LOCALE } from '@scia/contracts/locale';
import type { MediaItem } from './media.ts';
import {
  checkPairing,
  needsPairing,
  OUTCOME_TEXT,
  SendOutcome,
  sendToScia,
} from './scia-client.ts';
import { loadSettings, mediaOfTab } from './storage.ts';

const KIND_LABEL: Readonly<Record<MediaItem['kind'], string>> = { video: 'Video', audio: 'Audio' };

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`popup.html is missing #${id}`);
  return found;
}

const megabyteCount = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

// The unit never wraps away from its number, as in the app (apps/renderer/src/lib/format.ts).
function megabytes(bytes: number): string {
  return `${megabyteCount.format(bytes / (1024 * 1024))}\u00a0MB`;
}

const status = element('status', HTMLParagraphElement);
const list = element('media', HTMLUListElement);
const all = element('all', HTMLButtonElement);
const pair = element('pair', HTMLButtonElement);

function say(text: string, problem = false): void {
  status.textContent = text;
  status.className = problem ? 'problem' : 'muted';
}

// Nothing answers on the port, or what refuses may not be Scia: the port is in the options too.
function offerOptions(outcome: SendOutcome): void {
  pair.textContent = needsPairing(outcome) ? 'Pair with Scia' : 'Open options';
  pair.hidden = outcome === SendOutcome.Sent || outcome === SendOutcome.Unsupported;
}

async function start(): Promise<void> {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const media = tab?.id === undefined ? [] : await mediaOfTab(tab.id);

  // The files Scia has not taken yet, each with its button.
  const unsent = new Map<MediaItem, HTMLButtonElement>();

  const send = async (items: readonly MediaItem[]): Promise<void> => {
    // One send at a time: its answer says which files are left.
    for (const button of [all, ...unsent.values()]) button.disabled = true;
    const outcome = await sendToScia(
      settings,
      items.map((item) => item.url),
      tab?.url,
    );
    say(OUTCOME_TEXT[outcome], outcome !== SendOutcome.Sent);
    if (outcome === SendOutcome.Sent) for (const item of items) unsent.delete(item);
    for (const button of unsent.values()) button.disabled = false;
    all.disabled = unsent.size === 0;
    offerOptions(outcome);
  };

  pair.addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });

  const pairing = await checkPairing(settings);
  if (pairing !== SendOutcome.Sent) {
    say(OUTCOME_TEXT[pairing], true);
    offerOptions(pairing);
    return;
  }

  if (media.length === 0) {
    say('No video or audio on this page. For a link, right-click it: “Download with Scia”.');
    return;
  }
  say(media.length === 1 ? '1 file on this page' : `${String(media.length)} files on this page`);

  // Latest first: what just started playing is what the person came for.
  for (const item of media.toReversed()) {
    const row = document.createElement('li');
    const text = document.createElement('div');
    text.className = 'text';
    const name = document.createElement('p');
    name.className = 'name';
    name.textContent = item.fileName;
    name.title = item.fileName;
    const details = document.createElement('p');
    details.className = 'muted';
    details.textContent =
      item.size === null
        ? KIND_LABEL[item.kind]
        : `${KIND_LABEL[item.kind]} · ${megabytes(item.size)}`;
    text.append(name, details);
    const button = document.createElement('button');
    button.textContent = 'Download';
    button.addEventListener('click', () => {
      void send([item]);
    });
    unsent.set(item, button);
    row.append(text, button);
    list.append(row);
  }

  all.hidden = media.length < 2;
  all.addEventListener('click', () => {
    void send(media.filter((item) => unsent.has(item)));
  });
}

void start();
