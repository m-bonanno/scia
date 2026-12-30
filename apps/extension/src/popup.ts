import type { PageFolder } from '@scia/contracts';
import { inBatches } from '@scia/contracts/batches';
import { LOCALE } from '@scia/contracts/locale';
import { SessionIntent, SITE_NAME, type SiteId, siteOfLink } from '@scia/contracts/site-sessions';
import { matchesWords, searchWords } from '@scia/core';
import { askPage, POSTS_HERE } from './ask-page.ts';
import type { MediaItem } from './media.ts';
import { folderNameOf } from './page-folder.ts';
import { linkedFiles, type LinkedFile, linksHere, type PageLink } from './page-links.ts';
import { askScia, sciaAnswers, showPresence } from './presence.ts';
import { believed, listsFiles, ownOf, readerOf } from './posts.ts';
import {
  needsPairing,
  OUTCOME_TEXT,
  type Pairing,
  SendOutcome,
  sendToScia,
} from './scia-client.ts';
import type { PageOwn, PagePost } from './sites/post-reader.ts';
import { handOver, heldByScia, sendLinks, SessionOutcome } from './session.ts';
import { handedSites, loadSettings, mediaOfTab } from './storage.ts';
import { wearLastTheme, wearThemeOfScia } from './theme.ts';

wearLastTheme();

// How often a closed Scia is looked for while the popup is open.
const LOOK_AGAIN_MS = 1000;
// How long a page may take to give its links before it is said to have none.
const PAGE_ANSWERS_MS = 2000;
const KIND_LABEL: Readonly<Record<LinkedFile['kind'], string>> = {
  image: 'Picture',
  video: 'Video',
  audio: 'Audio',
};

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
const closed = element('closed', HTMLParagraphElement);
const list = element('media', HTMLUListElement);
const all = element('all', HTMLButtonElement);
const thisPost = element('post', HTMLButtonElement);
const narrowing = element('narrow', HTMLDivElement);
const search = element('search', HTMLInputElement);
const kinds = [...element('kinds', HTMLDivElement).querySelectorAll('button')];
const pair = element('pair', HTMLButtonElement);
const account = element('account', HTMLElement);
const accountText = element('account-text', HTMLParagraphElement);
const letScia = element('let', HTMLButtonElement);

function say(text: string, problem = false): void {
  status.textContent = text;
  status.className = problem ? 'problem' : 'muted';
}

// What the status says while there is nothing to tell of a send.
let resting = '';
function rest(text: string): void {
  resting = text;
  say(text);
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
      return `Scia can use your ${name} account. Each ${name} link you send from this browser renews the sign-in. To take it back, open Scia’s Settings.`;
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

// Whether a link sent from here renews the session by itself: then a press has nothing to add.
async function renews(site: SiteId): Promise<boolean> {
  return 'cookies' in chrome && (await handedSites()).includes(site);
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
  if (held.sites.includes(site)) {
    if (await renews(site)) {
      sayOfAccount(sessionText(SessionOutcome.Handed, site));
      return;
    }
    sayOfAccount(`Scia can use your ${name} account, but it is not renewed from this browser.`);
    letScia.textContent = 'Send this browser’s sign-in';
  } else {
    sayOfAccount(
      `Scia can download what ${name} shows only to you. It gets this browser’s ${name} sign-in, now and with each ${name} link you send, and keeps it on this computer. ${name} may limit an account that a program uses.`,
    );
    letScia.textContent = `Let Scia use your ${name} account`;
  }
  letScia.hidden = false;
  letScia.addEventListener('click', () => {
    // Not `disabled`, which would lose the focus.
    if (letScia.ariaDisabled === 'true') return;
    letScia.ariaDisabled = 'true';
    // Asked inside the press, as the browser wants.
    void chrome.permissions
      .request({ permissions: ['cookies'] })
      .catch(() => false)
      .then(async (granted) => {
        if (!granted) {
          sayOfAccount('The browser did not let the extension read the sign-in.', true);
          return false;
        }
        const outcome = await handOver(pairing, site, SessionIntent.Press);
        const handed = outcome === SessionOutcome.Handed;
        sayOfAccount(`${handed ? 'Sent. ' : ''}${sessionText(outcome, site)}`, !handed);
        // It stays pressed: the same sentence again would look as if nothing had happened.
        if (handed) letScia.textContent = 'Sign-in sent';
        return handed;
      })
      .then((handed) => {
        letScia.ariaDisabled = String(handed);
      });
  });
}

// The post the page is of, in the place of the files its player loaded: pieces, of other posts too.
function offerPost(
  site: string,
  { link, thing }: PageOwn,
  deliver: (urls: readonly string[]) => Promise<SendOutcome>,
  after: (outcome: SendOutcome) => void,
): void {
  const several = thing === 'stories';
  rest(several ? `Stories of ${site}` : `A ${thing} of ${site}`);
  thisPost.textContent = `Download ${several ? 'these' : 'this'} ${thing}`;
  thisPost.hidden = false;
  thisPost.addEventListener('click', () => {
    thisPost.disabled = true;
    void deliver([link]).then((outcome) => {
      // It can be sent again: disabled, it would lose the focus.
      thisPost.disabled = false;
      thisPost.focus();
      after(outcome);
    });
  });
}

type Thing = 'file' | 'post';
const countText = (count: number, thing: Thing): string =>
  `${String(count)} ${thing}${count === 1 ? '' : 's'} on this page`;

// One line of the list: a file the page loaded or links to, or a post it shows.
interface Entry {
  readonly link: string;
  title: string;
  readonly details: string;
  readonly hint: string;
  readonly kind: string;
  readonly picture: HTMLElement | undefined;
}

interface Row {
  readonly entry: Entry;
  readonly row: HTMLLIElement;
  readonly name: HTMLElement;
  readonly button: HTMLButtonElement;
}

// What the page is called, which says more than the name its site gives a file.
function titleOf(
  tab: chrome.tabs.Tab | undefined,
  fileName: string,
  place: number | undefined,
): string {
  const page = tab?.title?.trim() ?? '';
  if (page === '') return fileName;
  return place === undefined ? page : `${String(place)}. ${page}`;
}

function onceSeen(picture: HTMLElement, show: () => void): void {
  picture.className = 'picture';
  picture.ariaHidden = 'true';
  new IntersectionObserver(([seen], observer) => {
    if (seen?.isIntersecting !== true) return;
    observer.disconnect();
    show();
  }).observe(picture);
}

// The video itself, at its first second, asked of its own host once its row is seen; nothing where
// the host does not give it to the extension.
function frameOf(item: MediaItem): HTMLVideoElement {
  const picture = document.createElement('video');
  picture.muted = true;
  picture.preload = 'metadata';
  onceSeen(picture, () => {
    picture.src = `${item.url.split('#')[0] ?? ''}#t=1`;
  });
  return picture;
}

// The picture the page shows of a post, or in a link to a file. Fetched and drawn from memory:
// Instagram's host lets no other page draw it by its address.
function pictureOf(address: string | undefined): HTMLElement {
  if (address === undefined) {
    const none = document.createElement('div');
    none.className = 'picture';
    return none;
  }
  const picture = document.createElement('img');
  picture.alt = '';
  onceSeen(picture, () => {
    void fetch(address, { credentials: 'omit' })
      .then(async (response) => {
        if (response.ok) picture.src = URL.createObjectURL(await response.blob());
      })
      // Its place stays empty.
      .catch(() => undefined);
  });
  return picture;
}

// A private window's page is not asked for anything from the ordinary one: no picture there.
function fileEntries(media: readonly MediaItem[], tab: chrome.tabs.Tab | undefined): Entry[] {
  // Latest first: what just started playing is what the person came for.
  return media.toReversed().map((item, at): Entry => {
    const title = titleOf(tab, item.fileName, media.length > 1 ? at + 1 : undefined);
    return {
      link: item.url,
      title,
      details: [
        KIND_LABEL[item.kind],
        ...(item.size === null ? [] : [megabytes(item.size)]),
        ...(title === item.fileName ? [] : [item.fileName]),
      ].join(' · '),
      hint: item.fileName,
      kind: item.kind,
      picture: tab?.incognito !== true && item.kind === 'video' ? frameOf(item) : undefined,
    };
  });
}

// `before` is how many files stand above them.
function linkedEntries(
  files: readonly LinkedFile[],
  tab: chrome.tabs.Tab | undefined,
  before: number,
): Entry[] {
  const several = before + files.length > 1;
  return files.map(({ url, kind, fileName, picture }, at): Entry => {
    const title = titleOf(tab, fileName, several ? before + at + 1 : undefined);
    return {
      link: url,
      title,
      details: [KIND_LABEL[kind], ...(title === fileName ? [] : [fileName])].join(' · '),
      hint: fileName,
      kind,
      picture: tab?.incognito === true ? undefined : pictureOf(picture),
    };
  });
}

function postEntries(posts: readonly PagePost[], tab: chrome.tabs.Tab | undefined): Entry[] {
  return posts.map((post) => ({
    link: post.link,
    title: post.title,
    details: post.video ? KIND_LABEL.video : KIND_LABEL.image,
    hint: post.link,
    kind: '',
    picture: tab?.incognito === true ? undefined : pictureOf(post.picture),
  }));
}

// None where the page's script does not answer, as in a tab opened before the extension was.
async function postsOf(tab: chrome.tabs.Tab | undefined): Promise<PagePost[]> {
  if (tab?.id === undefined) return [];
  try {
    return believed(await askPage({ id: tab.id, url: tab.url }, POSTS_HERE));
  } catch {
    return [];
  }
}

// The links of the page in front, as it stands: one that never ends loading answers too. None on a
// site of posts, nor where the browser lets nothing run, as on a page of its own.
async function linksOf(tab: chrome.tabs.Tab | undefined): Promise<PageLink[]> {
  if (tab?.id === undefined || readerOf(tab.url) !== undefined) return [];
  try {
    const [main] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: linksHere,
      injectImmediately: true,
    });
    return main?.result ?? [];
  } catch {
    return [];
  }
}

function entitle({ entry, name, button }: Row, title: string): void {
  entry.title = title;
  name.textContent = title;
  name.title = title;
  button.ariaLabel = `Download ${title}`;
}

function rowOf(entry: Entry, button: HTMLButtonElement): Row {
  const line = document.createElement('li');
  const text = document.createElement('div');
  text.className = 'text';
  const name = document.createElement('p');
  name.className = 'name';
  const details = document.createElement('p');
  details.className = 'muted details';
  details.textContent = entry.details;
  details.title = entry.hint;
  text.append(name, details);
  if (entry.picture !== undefined) line.append(entry.picture);
  line.append(text, button);
  const row: Row = { entry, row: line, name, button };
  entitle(row, entry.title);
  return row;
}

async function start(): Promise<void> {
  const settings = await loadSettings();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const media =
    tab?.id === undefined || (tab.url !== undefined && !listsFiles(tab.url))
      ? []
      : await mediaOfTab(tab.id);
  const links = linksOf(tab);

  const deliver = (urls: readonly string[], pageFolder?: PageFolder): Promise<SendOutcome> =>
    (tab?.incognito === true ? sendToScia : sendLinks)(settings, urls, {
      referrer: tab?.url,
      pageFolder,
    });

  // What Scia has not taken yet, each with its button.
  const unsent = new Map<Entry, HTMLButtonElement>();

  let shown: readonly Row[] = [];
  let kind = '';
  let sending = false;
  // As Scia last answered: while it is closed the list is seen, and nothing in it can be pressed.
  let standing: SendOutcome | undefined;
  let focused: Element | null = null;
  const offerAll = (): void => {
    const off = sending || standing !== SendOutcome.Sent;
    for (const button of unsent.values()) button.disabled = off;
    all.disabled = off || !shown.some(({ entry }) => unsent.has(entry));
  };

  const lookAgain = (): void => {
    setTimeout(() => {
      void sciaAnswers(settings.port).then(async (answers) => {
        if (answers) back(await askScia());
        else lookAgain();
      });
    }, LOOK_AGAIN_MS);
  };
  const stands = (outcome: SendOutcome): void => {
    const gone = outcome === SendOutcome.Unreachable;
    if (gone) lookAgain();
    if (outcome === standing) return;
    standing = outcome;
    if (gone) focused = document.activeElement;
    closed.hidden = !gone;
    thisPost.disabled = outcome !== SendOutcome.Sent;
    letScia.disabled = gone;
    offerAll();
    offerOptions(outcome);
    void showPresence(outcome);
    if (outcome === SendOutcome.Sent) void wearThemeOfScia(settings);
    // What had the focus lost it as it was turned off.
    if (!gone && document.activeElement === document.body && focused instanceof HTMLElement)
      focused.focus();
  };
  let accountOffered = false;
  const back = (outcome: SendOutcome): void => {
    if (outcome !== SendOutcome.Sent && outcome !== SendOutcome.Unreachable)
      say(OUTCOME_TEXT[outcome], true);
    stands(outcome);
    if (outcome !== SendOutcome.Sent || accountOffered) return;
    accountOffered = true;
    void offerAccount(settings, tab);
  };

  // A Scia found closed is not a sentence to read: what it did not take can be sent once it is open.
  const after = (outcome: SendOutcome): void => {
    if (outcome === SendOutcome.Unreachable) {
      say(resting);
      stands(outcome);
      return;
    }
    say(OUTCOME_TEXT[outcome], outcome !== SendOutcome.Sent);
    offerOptions(outcome);
  };

  // The folder of the page is for several of its files (#940): one alone goes loose, as by its own button.
  const folderOf = (entries: readonly Entry[]): PageFolder | undefined => {
    const name = entries.length < 2 ? undefined : folderNameOf(tab?.title, tab?.url);
    return name === undefined ? undefined : { name, press: crypto.randomUUID() };
  };

  const send = async (entries: readonly Entry[], pageFolder?: PageFolder): Promise<void> => {
    sending = true;
    // One send at a time: its answer says which files are left.
    for (const button of [all, ...unsent.values()]) button.disabled = true;
    let outcome: SendOutcome = SendOutcome.Sent;
    for (const batch of inBatches(entries)) {
      outcome = await deliver(
        batch.map(({ link }) => link),
        pageFolder,
      );
      if (outcome !== SendOutcome.Sent) break;
      for (const entry of batch) unsent.delete(entry);
    }
    sending = false;
    offerAll();
    after(outcome);
  };

  pair.addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });

  const pairing = await askScia();
  back(pairing);
  if (pairing !== SendOutcome.Sent && pairing !== SendOutcome.Unreachable) return;

  const site = readerOf(tab?.url)?.name;
  const own = ownOf(tab?.url);
  if (site !== undefined && own !== undefined) {
    offerPost(site, own, deliver, after);
    return;
  }

  // On a live or a highlight, the files; in a feed, its posts.
  const thing: Thing = site === undefined || media.length > 0 ? 'file' : 'post';
  const entries = thing === 'file' ? fileEntries(media, tab) : postEntries(await postsOf(tab), tab);
  const sayNone = (): void => {
    say(
      site === undefined
        ? 'No video or audio on this page. For a link, right-click it: “Download with Scia”.'
        : `Open a post of ${site}, or right-click one: “Download this post with Scia”.`,
    );
  };
  const rows: Row[] = [];
  // Whether the page links to more files than are listed.
  let more = false;

  const narrow = (): void => {
    const words = searchWords(search.value);
    const isShown = ({ entry }: Row): boolean =>
      (kind === '' || kind === entry.kind) && matchesWords([entry.title, entry.hint], words);
    shown = rows.filter((each) => {
      each.row.hidden = !isShown(each);
      return !each.row.hidden;
    });
    const narrowed = shown.length < rows.length;
    const count = countText(rows.length, thing);
    if (narrowed) rest(`${String(shown.length)} of ${more ? 'the first ' : ''}${count}`);
    else rest(more ? `The first ${count}` : count);
    all.textContent = narrowed ? 'Download these' : 'Download all';
    all.hidden = shown.length < 2;
    offerAll();
  };
  search.addEventListener('input', narrow);
  for (const button of kinds) {
    button.addEventListener('click', () => {
      kind = button.value;
      for (const each of kinds) each.ariaPressed = String(each === button);
      narrow();
    });
  }
  // Told apart by their sound and picture: posts have no such kinds.
  element('kinds', HTMLDivElement).hidden = thing === 'post';
  const add = (added: readonly Entry[]): void => {
    const news = added.map((entry): Row => {
      const button = document.createElement('button');
      button.textContent = 'Download';
      button.addEventListener('click', () => {
        void send([entry]);
      });
      unsent.set(entry, button);
      return rowOf(entry, button);
    });
    rows.push(...news);
    list.append(...news.map(({ row }) => row));
    narrowing.hidden = settings.searchOver === null || rows.length <= settings.searchOver;
    narrow();
  };

  all.addEventListener('click', () => {
    const left = shown.map(({ entry }) => entry).filter((entry) => unsent.has(entry));
    void send(left, thing === 'file' ? folderOf(left) : undefined);
  });

  if (entries.length > 0) add(entries);
  const unanswered = entries.length > 0 ? undefined : setTimeout(sayNone, PAGE_ANSWERS_MS);
  const linked = linkedFiles(
    await links,
    media.map(({ url }) => url),
  );
  clearTimeout(unanswered);
  more = linked.more;
  if (linked.files.length > 0) {
    const [first] = rows;
    // It was alone, and named as such.
    if (first !== undefined && rows.length === 1) entitle(first, titleOf(tab, first.entry.hint, 1));
    add(linkedEntries(linked.files, tab, entries.length));
  } else if (entries.length === 0) sayNone();
}

void start();
