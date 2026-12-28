import { LOCALE } from '@scia/contracts/locale';
import { SessionIntent, SITE_NAME, type SiteId, siteOfLink } from '@scia/contracts/site-sessions';
import type { MediaItem } from './media.ts';
import { postOf } from './posts.ts';
import {
  checkPairing,
  needsPairing,
  OUTCOME_TEXT,
  type Pairing,
  SendOutcome,
  sendToScia,
} from './scia-client.ts';
import { handOver, heldByScia, sendLinks, SessionOutcome } from './session.ts';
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
const thisPost = element('post', HTMLButtonElement);
const pair = element('pair', HTMLButtonElement);
const account = element('account', HTMLElement);
const accountText = element('account-text', HTMLParagraphElement);
const letScia = element('let', HTMLButtonElement);

function say(text: string, problem = false): void {
  status.textContent = text;
  status.className = problem ? 'problem' : 'muted';
}

// Nothing answers on the port, or what refuses may not be Scia: the port is in the options too.
function offerOptions(outcome: SendOutcome): void {
  pair.textContent = needsPairing(outcome) ? 'Pair with Scia' : 'Open options';
  pair.hidden = outcome === SendOutcome.Sent || outcome === SendOutcome.Unsupported;
}

function sayOfAccount(text: string, problem = false): void {
  accountText.textContent = text;
  accountText.className = problem ? 'problem' : 'muted';
}

function sessionText(outcome: SessionOutcome, site: SiteId): string {
  const name = SITE_NAME[site];
  switch (outcome) {
    case SessionOutcome.Handed:
      return `Scia can use your ${name} account. To take it back, open Scia’s Settings.`;
    case SessionOutcome.SignedOut:
      return `Sign in to ${name} in this browser first.`;
    case SessionOutcome.NotKept:
      return 'Scia could not keep it where this computer protects it.';
    case SessionOutcome.NotScia:
      return OUTCOME_TEXT.unreachable;
    case SessionOutcome.NotHeld:
    case SessionOutcome.Refused:
      return 'Scia did not take it. Try again.';
  }
}

// On a page of a site whose session Scia may use (docs/adr/0034): the way to hand it over, or that
// Scia has it.
async function offerAccount(pairing: Pairing, tab: chrome.tabs.Tab | undefined): Promise<void> {
  const site = tab?.url === undefined ? undefined : siteOfLink(tab.url);
  // The cookies of a private window are not those the extension reads.
  if (site === undefined || tab?.incognito === true) return;
  const held = await heldByScia(pairing);
  if (held === undefined) return;
  account.hidden = false;
  const name = SITE_NAME[site];
  const again = 'Send the sign-in again';
  if (held.sites.includes(site)) {
    sayOfAccount(sessionText(SessionOutcome.Handed, site));
    letScia.textContent = again;
  } else {
    sayOfAccount(
      `Scia can download what ${name} shows only to you. It gets this browser’s ${name} sign-in, now and with each ${name} link you send, and keeps it on this computer. ${name} may limit an account that a program uses.`,
    );
    letScia.textContent = `Let Scia use your ${name} account`;
  }
  letScia.hidden = false;
  letScia.addEventListener('click', () => {
    letScia.disabled = true;
    // Asked inside the press, as the browser wants.
    void chrome.permissions
      .request({ permissions: ['cookies'] })
      .then(async (granted) => {
        if (!granted) {
          sayOfAccount('The browser did not let the extension read the sign-in.', true);
          return;
        }
        const outcome = await handOver(pairing, site, SessionIntent.Press);
        const handed = outcome === SessionOutcome.Handed;
        sayOfAccount(sessionText(outcome, site), !handed);
        if (handed) letScia.textContent = again;
      })
      .finally(() => {
        letScia.disabled = false;
        // Disabled, it lost it.
        letScia.focus();
      });
  });
}

// The post the page is of, in the place of the files its player loaded: pieces, of other posts too.
function offerPost(
  site: SiteId,
  post: string,
  deliver: (urls: readonly string[]) => Promise<SendOutcome>,
): void {
  say(`A post of ${SITE_NAME[site]}`);
  thisPost.hidden = false;
  thisPost.addEventListener('click', () => {
    thisPost.disabled = true;
    void deliver([post]).then((outcome) => {
      say(OUTCOME_TEXT[outcome], outcome !== SendOutcome.Sent);
      // It can be sent again: disabled, it would lose the focus.
      thisPost.disabled = false;
      thisPost.focus();
      offerOptions(outcome);
    });
  });
}

async function start(): Promise<void> {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const media = tab?.id === undefined ? [] : await mediaOfTab(tab.id);

  const deliver = (urls: readonly string[]): Promise<SendOutcome> =>
    (tab?.incognito === true ? sendToScia : sendLinks)(settings, urls, tab?.url);

  // The files Scia has not taken yet, each with its button.
  const unsent = new Map<MediaItem, HTMLButtonElement>();

  const send = async (items: readonly MediaItem[]): Promise<void> => {
    // One send at a time: its answer says which files are left.
    for (const button of [all, ...unsent.values()]) button.disabled = true;
    const outcome = await deliver(items.map((item) => item.url));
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

  void offerAccount(settings, tab);

  const site = tab?.url === undefined ? undefined : siteOfLink(tab.url);
  const post = postOf(tab?.url);
  if (site !== undefined && post !== undefined) {
    offerPost(site, post, deliver);
    return;
  }

  if (media.length === 0) {
    say(
      site === undefined
        ? 'No video or audio on this page. For a link, right-click it: “Download with Scia”.'
        : `Open a post of ${SITE_NAME[site]}, or right-click one: “Download this post with Scia”.`,
    );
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
