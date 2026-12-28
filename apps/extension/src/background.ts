import { cookieHostsOf, SiteId, siteOfLink } from '@scia/contracts/site-sessions';
import { mediaOf } from './media.ts';
import { postOf, WHICH_POST } from './posts.ts';
import { isHttp, needsPairing, SendOutcome, sendToScia } from './scia-client.ts';
import { sendLinks } from './session.ts';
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
  await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOUR });
  await chrome.action.setBadgeText({ tabId, text: count === 0 ? '' : String(count) });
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
  urls: readonly string[],
  referrer: string | undefined,
  tab: chrome.tabs.Tab | undefined,
): Promise<SendOutcome> {
  const send = tab?.incognito === true ? sendToScia : sendLinks;
  const outcome = await send(await loadSettings(), urls, referrer);
  if (needsPairing(outcome)) await chrome.runtime.openOptionsPage();
  await showOutcome(tab?.id, outcome);
  return outcome;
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
    documentUrlPatterns: Object.values(SiteId)
      .flatMap(cookieHostsOf)
      .map((host) => `*://*.${host}/*`),
  });
});

// What the page's script says was right-clicked; the page's own address when it does not answer, as
// in a tab opened before the extension was.
async function postClicked(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<string | undefined> {
  const page = tab?.url ?? info.pageUrl;
  if (tab?.id === undefined || page === undefined || siteOfLink(page) === undefined) {
    return undefined;
  }
  try {
    const said: unknown = await chrome.tabs.sendMessage(tab.id, WHICH_POST, { frameId: 0 });
    return postOf(typeof said === 'string' ? said : undefined);
  } catch {
    return postOf(page);
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID && info.menuItemId !== POST_MENU_ID) return;
  void (async () => {
    // A picture in a link to no file, such as an e-mail address: the picture. What a post shows is
    // the post: its video alone is a piece of it, with a name that says nothing.
    const link = [info.linkUrl].find(isHttp);
    const url = link ?? (await postClicked(info, tab)) ?? [info.srcUrl].find(isHttp);
    if (url === undefined) await showOutcome(tab?.id, SendOutcome.Unsupported);
    else await deliver([url], info.pageUrl, tab);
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

chrome.tabs.onRemoved.addListener((tabId) => {
  void forgetTab(tabId);
});

// A site that changes the address of its page and loads none, as many do now.
chrome.tabs.onUpdated.addListener((tabId, { url }) => {
  if (url === undefined) return;
  void atAddress(tabId, url).then((moved) => (moved ? showCount(tabId, 0) : undefined));
});

// The browser's own downloads, when the person asked for them to go to Scia. The browser's
// download is stopped only once Scia has taken the link: a closed Scia loses nothing.
chrome.downloads.onCreated.addListener((item) => {
  void (async () => {
    const settings = await loadSettings();
    if (!settings.interceptDownloads) return;
    const url = item.finalUrl === '' ? item.url : item.finalUrl;
    const send = item.incognito ? sendToScia : sendLinks;
    const outcome = await send(settings, [url], item.referrer === '' ? undefined : item.referrer);
    if (outcome !== SendOutcome.Sent) return;
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
  })();
});
