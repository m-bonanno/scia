import manifest from '../static/manifest.json' with { type: 'json' };
import { askPage, WHICH_POST } from './ask-page.ts';
import { isOfSites } from './kept-sites.ts';
import { mediaOf } from './media.ts';
import { ownOf, readerOf } from './posts.ts';
import { lookForScia, showPresence } from './presence.ts';
import {
  isHttp,
  isMagnet,
  needsPairing,
  type Pairing,
  sendMagnet,
  SendOutcome,
  sendToScia,
  takeByScia,
} from './scia-client.ts';
import { isScia, sendLinks } from './session.ts';
import {
  atAddress,
  atNewPage,
  forgetTab,
  loadSettings,
  mediaOfTab,
  rememberMedia,
} from './storage.ts';

const MENU_ID = 'scia-download';
const POST_MENU_ID = 'scia-download-post';
const BADGE_COLOUR = '#c94a14';
const FEEDBACK_MS = 1500;

async function showCount(tabId: number, count: number): Promise<void> {
  const { countOnIcon } = await loadSettings();
  await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOUR });
  await chrome.action.setBadgeText({
    tabId,
    text: count === 0 || !countOnIcon ? '' : String(count),
  });
}

async function showCounts(): Promise<void> {
  for (const { id } of await chrome.tabs.query({}))
    // A tab closed meanwhile has no icon to write on: the others have.
    if (id !== undefined) await showCount(id, (await mediaOfTab(id)).length).catch(() => undefined);
}

// The badge says for a moment how a send went, without a notification to dismiss.
async function showOutcome(tabId: number | undefined, outcome: SendOutcome): Promise<void> {
  if (tabId === undefined || tabId < 0) return;
  await chrome.action.setBadgeText({ tabId, text: outcome === SendOutcome.Sent ? '✓' : '!' });
  setTimeout(() => {
    void mediaOfTab(tabId).then((media) => showCount(tabId, media.length));
  }, FEEDBACK_MS);
}

async function deliver(
  send: (pairing: Pairing) => Promise<SendOutcome>,
  tab: chrome.tabs.Tab | undefined,
): Promise<void> {
  const outcome = await send(await loadSettings());
  if (needsPairing(outcome)) await chrome.runtime.openOptionsPage();
  void showPresence(outcome);
  await showOutcome(tab?.id, outcome);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: 'Download with Scia',
    contexts: ['link', 'video', 'audio', 'image'],
    targetUrlPatterns: ['http://*/*', 'https://*/*'],
  });
  // Where the browser sees neither a link nor a picture, as Instagram lays a layer over its photos,
  // and on a player's `blob:` video, which the patterns above leave out. On a video with an address
  // of its own both are offered, and the browser puts them in a menu of the extension's.
  chrome.contextMenus.create({
    id: POST_MENU_ID,
    title: 'Download this post with Scia',
    contexts: ['page', 'video'],
    documentUrlPatterns: manifest.content_scripts.flatMap(({ matches }) => matches),
  });
});

// What the page's script says was right-clicked; the page's own address when it does not answer, as
// in a tab opened before the extension was.
async function postClicked(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<string | undefined> {
  const page = tab?.url ?? info.pageUrl;
  if (tab?.id === undefined || readerOf(page) === undefined) return undefined;
  try {
    const said = await askPage({ id: tab.id, url: page }, WHICH_POST);
    return ownOf(typeof said === 'string' ? said : undefined)?.link;
  } catch {
    return ownOf(page)?.link;
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID && info.menuItemId !== POST_MENU_ID) return;
  void (async () => {
    // A picture in a link to no file, such as an e-mail address: the picture. What a post shows is
    // the post: its video alone is a piece of it, with a name that says nothing.
    const { linkUrl } = info;
    if (isMagnet(linkUrl)) {
      await deliver((pairing) => sendMagnet(pairing, linkUrl), tab);
      return;
    }
    const link = [linkUrl].find(isHttp);
    const url = link ?? (await postClicked(info, tab)) ?? [info.srcUrl].find(isHttp);
    if (url === undefined) await showOutcome(tab?.id, SendOutcome.Unsupported);
    else {
      const send = tab?.incognito === true ? sendToScia : sendLinks;
      await deliver((pairing) => send(pairing, [url], { referrer: info.pageUrl }), tab);
    }
  })();
});

// The media a page loads, seen in the answers it receives. Nothing is changed or held back.
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return undefined;
    const media = mediaOf(details);
    if (media !== undefined) {
      void rememberMedia(details.tabId, media).then((count) => showCount(details.tabId, count));
    }
    return undefined;
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'object', 'other'] },
  ['responseHeaders'],
);

// A new page in the tab: what the old one played is gone.
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId >= 0) void atNewPage(details.tabId, details.url);
    return undefined;
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['main_frame'] },
);

// Whether Scia is open, for the icon to say it (#742): asked as the person comes to a tab or a
// window, and at the shortest interval the browser wakes the worker at.
const LOOK = 'look-for-scia';
const LOOK_MINUTES = 0.5;
const look = (): void => {
  void lookForScia();
};
chrome.tabs.onActivated.addListener(look);
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) look();
});
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === LOOK) look();
});
void chrome.alarms.get(LOOK).then(async (set) => {
  // Set again at each wake, it would never ring.
  if (set === undefined) await chrome.alarms.create(LOOK, { periodInMinutes: LOOK_MINUTES });
});
look();

chrome.tabs.onRemoved.addListener((tabId) => {
  void forgetTab(tabId);
});

// A site that changes the address of its page and loads none, as many do now.
chrome.tabs.onUpdated.addListener((tabId, { url }) => {
  if (url === undefined) return;
  void atAddress(tabId, url).then((moved) => (moved ? showCount(tabId, 0) : undefined));
});

// The browser's own downloads, when the person asked for them to go to Scia. The browser's is
// stopped only once Scia has taken the link: a closed Scia, or a file it cannot reach, loses nothing.
async function takenByScia(item: chrome.downloads.DownloadItem): Promise<boolean> {
  const settings = await loadSettings();
  const url = item.finalUrl === '' ? item.url : item.finalUrl;
  // Another extension's is its own, and one of unknown size cannot be told from a login's page.
  if (!settings.interceptDownloads || item.byExtensionId !== undefined) return false;
  if (!isHttp(url) || item.totalBytes <= 0) return false;
  if (item.totalBytes < settings.takeFromBytes) return false;
  if (isOfSites([url, item.url, item.referrer], settings.keptSites)) return false;
  // The browser's own copy is given up on its word (#730).
  if (!(await isScia(settings))) return false;
  const outcome = await takeByScia(settings, {
    url,
    totalBytes: item.totalBytes,
    fileName: item.filename,
    ...(isHttp(item.referrer) ? { referrer: item.referrer } : {}),
  });
  if (outcome !== SendOutcome.Sent) return false;
  await chrome.downloads.cancel(item.id);
  // One that ended meanwhile is a file on the disk: it stays in the browser's list.
  await chrome.downloads.erase({ id: item.id, state: 'interrupted' });
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  await showOutcome(tab?.id, outcome);
  return true;
}

// Heard before the browser names the file: it waits for `suggest`, and until then asks nobody where
// to save it and ends no download, however small.
function beforeNamed(item: chrome.downloads.DownloadItem, suggest: () => void): true {
  void takenByScia(item)
    .catch(() => false)
    .then((taken) => {
      if (!taken) suggest();
    });
  return true;
}

// While anyone listens there, Chrome forgets the names other extensions give to their downloads: it
// is listened to only while the person wants it. Added at once all the same, or the event that
// wakes the worker would find nobody.
const naming = chrome.downloads.onDeterminingFilename;
naming.addListener(beforeNamed);

async function listenWhileWanted(): Promise<void> {
  const { interceptDownloads } = await loadSettings();
  if (!interceptDownloads) naming.removeListener(beforeNamed);
  else if (!naming.hasListener(beforeNamed)) naming.addListener(beforeNamed);
}

chrome.storage.onChanged.addListener((changes) => {
  if ('interceptDownloads' in changes) void listenWhileWanted();
  if ('token' in changes || 'port' in changes) look();
  if ('countOnIcon' in changes) void showCounts();
});
void listenWhileWanted();
