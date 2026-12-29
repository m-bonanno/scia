import { DEFAULT_API_PORT } from '@scia/contracts/endpoint';
import { isSiteId, type SiteId } from '@scia/contracts/site-sessions';
import { type MediaItem, withMedia } from './media.ts';
import { listsFiles } from './posts.ts';
import type { Pairing } from './scia-client.ts';

export interface ExtensionSettings extends Pairing {
  // Off until the person asks, and offered once the extension is paired (the owner, #207).
  readonly interceptDownloads: boolean;
  // Under it the browser keeps its own download: 0 keeps none for its size (#743).
  readonly takeFromBytes: number;
  readonly keptSites: readonly string[];
  // The popup's search shows over this many files; null, never.
  readonly searchOver: number | null;
  readonly countOnIcon: boolean;
}

const DEFAULTS: ExtensionSettings = {
  token: '',
  port: DEFAULT_API_PORT,
  interceptDownloads: false,
  takeFromBytes: 0,
  keptSites: [],
  searchOver: 6,
  countOnIcon: true,
};

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export async function loadSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  return {
    token: typeof stored.token === 'string' ? stored.token : DEFAULTS.token,
    port: typeof stored.port === 'number' ? stored.port : DEFAULTS.port,
    interceptDownloads:
      typeof stored.interceptDownloads === 'boolean'
        ? stored.interceptDownloads
        : DEFAULTS.interceptDownloads,
    takeFromBytes: isCount(stored.takeFromBytes) ? stored.takeFromBytes : DEFAULTS.takeFromBytes,
    keptSites: Array.isArray(stored.keptSites)
      ? stored.keptSites.filter((site) => typeof site === 'string')
      : DEFAULTS.keptSites,
    searchOver:
      stored.searchOver === null || isCount(stored.searchOver)
        ? stored.searchOver
        : DEFAULTS.searchOver,
    countOnIcon:
      typeof stored.countOnIcon === 'boolean' ? stored.countOnIcon : DEFAULTS.countOnIcon,
  };
}

export async function saveSettings(settings: Partial<ExtensionSettings>): Promise<void> {
  await chrome.storage.local.set({ ...settings });
}

// The media of a tab live as long as the browser session: the service worker is stopped and
// started again at the browser's will, and would forget them.
function mediaKey(tabId: number): string {
  return `media:${String(tabId)}`;
}

function isMediaList(value: unknown): value is MediaItem[] {
  return Array.isArray(value);
}

export async function mediaOfTab(tabId: number): Promise<MediaItem[]> {
  const key = mediaKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key];
  return isMediaList(stored) ? stored : [];
}

// Reads and writes of the same list never interleave within one life of the worker.
let writes: Promise<unknown> = Promise.resolve();

export function rememberMedia(tabId: number, item: MediaItem): Promise<number> {
  const write = writes.then(async () => {
    const key = addressKey(tabId);
    // Not recorded for a tab opened before the extension was started.
    const address: unknown =
      (await chrome.storage.session.get(key))[key] ??
      (await chrome.tabs.get(tabId).catch(() => undefined))?.url;
    if (typeof address === 'string' && !listsFiles(address)) return 0;
    const list = withMedia(await mediaOfTab(tabId), item);
    await chrome.storage.session.set({ [mediaKey(tabId)]: list });
    return list.length;
  });
  writes = write.catch(() => undefined);
  return write;
}

// An address without its place in the page (`#…`), which is no other page.
const pageOf = (address: string): string => address.split('#')[0] ?? '';

function addressKey(tabId: number): string {
  return `address:${String(tabId)}`;
}

// The tab loads `address`, the same page again too, of which the browser tells no new address.
export function atNewPage(tabId: number, address: string): Promise<void> {
  const write = writes.then(async () => {
    await chrome.storage.session.remove(mediaKey(tabId));
    await chrome.storage.session.set({ [addressKey(tabId)]: pageOf(address) });
  });
  writes = write.catch(() => undefined);
  return write;
}

// The tab shows `address`: its media are forgotten when that is another page and none was loaded
// (#675). Says whether it was one.
export function atAddress(tabId: number, address: string): Promise<boolean> {
  const write = writes.then(async () => {
    const page = pageOf(address);
    const key = addressKey(tabId);
    const before = (await chrome.storage.session.get(key))[key];
    if (before === page) return false;
    await chrome.storage.session.set({ [key]: page });
    // The first address heard of a tab may be that of the page already there.
    if (before === undefined) return false;
    await chrome.storage.session.remove(mediaKey(tabId));
    return true;
  });
  writes = write.catch(() => undefined);
  return write;
}

export function forgetTab(tabId: number): Promise<void> {
  const write = writes.then(() =>
    chrome.storage.session.remove([mediaKey(tabId), addressKey(tabId)]),
  );
  writes = write.catch(() => undefined);
  return write;
}

// The sites whose session the person handed over from this browser: another browser's account is
// never replaced by this one's without a press here.
const HANDED = 'handedOver';

export async function handedSites(): Promise<SiteId[]> {
  const stored = (await chrome.storage.local.get(HANDED))[HANDED];
  return Array.isArray(stored) ? stored.filter(isSiteId) : [];
}

export async function rememberHanded(site: SiteId, handed: boolean): Promise<void> {
  const others = (await handedSites()).filter((each) => each !== site);
  await chrome.storage.local.set({ [HANDED]: handed ? [...others, site] : others });
}
