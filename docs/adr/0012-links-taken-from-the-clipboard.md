# ADR 0012 — Links taken from the clipboard: main reads, the engine keeps what it knows

- **Status**: accepted; point 4 amended by [ADR 0017](./0017-a-magnet-taken-from-the-clipboard.md); point 3 and its consequence on the three empty reads amended below, "Amendment — the clipboard's formats read before it is called empty" (#134); point 7's "nothing is asked of its host before its Start" amended below for a video's page, "Amendment — the title of a video's page read when it is taken" (#285); that amendment's points 3 and 6 amended below, "Amendment — a title given a read's time, and a second try" (#399); Instagram's posts offered below, "Amendment — an Instagram post copied" (#451); point 1's reader on Wayland amended below, "Amendment — the clipboard on Wayland, read by wl-paste" (#583); point 5's programs amended below, "Amendment — an address that ends as a program does" (#802); point 7's "nothing is asked" and the last of the consequences of #285 amended below for a file host's link, "Amendment — a file host's link named by the service" (#805)
- **Date**: 2026-11-21

## Context

The roadmap's M1 line "Clipboard watching (optional)" asks that a link the person copies anywhere — a browser, a chat, a document — be offered in Scia's list without pasting it. The owner decided what it does (21 November 2026, #128):

- With a switch in Settings, "Take links from the clipboard", off by default, Scia takes the copied links that are files or videos it knows: a link ending with the extension of a downloadable file; a file host's link (the domains AllDebrid lists); the page of a video on a site yt-dlp reads. Any other web page's address is left out, and so is a link to an image. Several links copied at once are all taken.
- They appear in the list in a new state, "Ready", and do not start: each row has Start and Remove, and "Start all" appears at the top while there are ready rows. A link already in the list is not added twice. Ready rows are kept after a restart.
- When Scia is hidden or not in front, a notification of the system says how many were added.
- A video's page is recognised by a list of sites kept in Scia, with nothing asked of the network when a link is copied.

The clipboard is a new kind of input: until now Scia read only what the person pasted into it, what the extension sent, and what a host answered.

## Decision

1. **Main reads the clipboard, and only main** — the page never does (`apps/desktop/src/engine/clipboard-watch.ts`). Electron has no event for a change of the clipboard: main reads its text **every second, and only while the switch is on**. In Electron 44 the read answers a promise, and **a clipboard the system will not open is answered with an empty text**, not a rejection — seen in a run: in a shell whose job limits the desktop, `clipboard.readText()` resolved `''`, while the same shell's own read failed with "Requested Clipboard operation did not succeed". So an empty read is passed over (point 3), as a rejection is. No permission is added to the page: `page-permissions.ts` still refuses every one but `clipboard-sanitized-write`.
2. **Main hears the switch in the engine's events.** The setting is `watchClipboard` (off by default, kept in `state.json`); every list the engine sends on `GET /events` carries it beside the downloads, so main turns the reading on or off the moment it changes, whoever changed it, and again after a restart of the engine — with no member added to the bridge and nothing asked on a timer.
3. **What is on the clipboard when the reading starts was copied for something else, and is not taken** — when the switch is turned on, and when Scia starts with it on. What was there belongs to the turn: until a read of this turn has found text, a read only learns what is there and offers nothing, so a first read that is refused, empty or late changes nothing; a read of a turn before an off and on is dropped. Three empty reads in a row at the start are a clipboard that is empty, and the next text is a copy. Afterwards an empty read is passed over: it tells nothing from the copy before it. Each text copied afterwards is read once, one read or hand-over at a time within a turn, and the count of what one copy added is said once, whatever number of requests it took.
4. **Main keeps no copy of what was copied**: only the digest (SHA-256) of the last text, which tells it from the next. Of a text, only its http(s) links leave main — a password copied goes nowhere — and the log says how many links, never which.
5. **The engine decides which links are taken**, because it holds what decides: main hands it the links on `POST /api/v1/downloads/offered`, with main's token (the extension's does not open it, ADR 0002), at most 200 a request, one copy at a time. The engine keeps a link when:
   - the last name of its path ends with the extension of a video, a sound, an archive or disc image, a document or a program (`fileKindOfName`): not an image, not a web page, and not a name in its query;
   - it is the page of one video on a site of `VIDEO_SITES` (`apps/server/src/offered-links.ts`), by its host — the site's domain or one of its names — and the shape of its path: a site's home, a channel, a list or a search is not one video;
   - it is a file host's: the connected service takes it, or — none connected — its host is on AllDebrid's public list (ADR 0006). The service is given five seconds to say; a link it has not said of by then is not taken.
6. **A link already in the list is not added again**, whatever its row's state, as the same address however its scheme and host were written. Two copies that arrive together add it once.
7. **"Ready" is a state of the contract** (`DownloadStatus.Ready`): the queue never starts it (`nextToStart` takes only `queued`), nothing is asked of its host before its Start, and it has no file on the disk. `POST /downloads/:id/start` starts one, `POST /downloads/start-ready` all of them, in their order and within the queue's limit. A ready row is not a download that needs Scia running: closing the window with only ready rows quits as with nothing to do, and the updater counts Scia as idle.
8. **When links were added while the window is not in front**, main asks the system to say "Added N links, ready to start"; a click opens the window.

## Alternatives considered

- **The page reads the clipboard** (`navigator.clipboard.readText`): it needs a permission the page is refused, works only while the page has the focus, and a hidden page reads nothing — the case the feature is for.
- **The system's own event for a change** (`AddClipboardFormatListener` on Windows): no polling, but a native module, which needs an ADR of its own (`apps/desktop/CLAUDE.md`, "No native modules"), for one system.
- **Asking yt-dlp about every copied page**: it would know every site it reads, but each copy would be a visit to that site — two seconds, and the site told of an address the person may have copied for anything else. Not chosen by the owner.
- **Main deciding which links are taken**: main has neither the file hosts' list nor the services; the engine would be asked anyway.
- **Starting what is copied at once**: the owner chose a row that waits for a press.

## Consequences

- While the switch is on, main reads the clipboard every second, whatever was copied. What is not an http(s) link stays in main's memory for that read alone; the links reach the engine's memory, and those it does not take are dropped there, in no file and no log.
- With no service connected, a copied link that is neither a file nor a known video's page may be the first of a run to need AllDebrid's public list: the same request ADR 0006 describes, with no key and no link.
- A copy whose hand-over failed — the engine restarting, or silent past main's limit — is logged and not offered again until something else is copied: offering it again at every beat would be a request and a warning a second while the engine is down. Pasting it still works.
- The three empty reads cut both ways. A clipboard that holds no text when the reading starts — empty, a picture, files copied in Explorer — makes a link copied within its first three seconds count as what was there: it is not taken. And a clipboard the system will not open for the first three seconds is taken for one that holds no text: what was on it, once it opens, is taken as a copy.
- A hand-over of a turn before an off and on can still be on its way while the new turn hands over a copy: two requests at once, which the engine's dedupe keeps from adding anything twice.
- A video on a site not in `VIDEO_SITES` is not taken from the clipboard; pasted, it is read as before. The list is kept by hand, and a site that changes the shape of its addresses is missed until it is changed.
- A process started under a job that limits the desktop cannot open the clipboard: every read is refused, and nothing is taken. A sandboxed shell on the owner's machine runs so: the E2E spec answers Electron's read in main, as it answers the folder dialog, and the real clipboard is tried by a person.
- Linux has a second clipboard, the selection: Scia reads the clipboard only, and Linux is untried.

## Amendment — the clipboard's formats read before it is called empty (2026-11-23, #134)

The owner decided (21 November 2026, #134): what is on the clipboard when the reading starts is never taken — the clipboard's formats are read before it is called empty, or the reading waits longer — and the exception of the three empty reads goes. `v1.0.0` waits for it.

Point 3 is amended: **until a turn knows what was there, each beat asks the clipboard's formats first, then its text** (`holdsText`, `clipboard.has('text/plain')` in main). The three empty reads are gone, and nothing is called empty by counting.

- **Formats with no text** — empty, a picture, files copied in Explorer — are known at once: the clipboard held no text, and a text read after that answer, in the same beat or later, is a copy, offered as any other. A link copied a moment after the switch is turned on is taken.
- **Formats with text** make the turn wait for the text itself, however long the system keeps the clipboard closed: an empty read is passed over, and the first text read is what was there, not taken.
- **Formats the system will not tell** (a rejection) tell nothing: the beat is passed over, as a refused read is.
- Once the turn knows, the formats are not asked again: each beat reads the text alone.
- Main's log says once a turn whether the clipboard held text when it started (`clipboard_start_known`, `text: true` or `false`), never what.

Why the formats can be believed when the text cannot: Electron 44 builds `has` on the list `clipboard.read()` exposes, whose standard types Chromium takes on Windows from `IsClipboardFormatAvailable`, which answers without opening the clipboard (`electron_api_clipboard.cc` at v44.10.1). A clipboard another program holds open still says it holds text. Under a job that limits the desktop the same call answers no format, as `OpenClipboard` there is refused (seen in a sandboxed shell on the owner's machine, 23 November 2026, from PowerShell): every read of the text there answers `''`, so nothing is taken, as before.

The first consequence about the three empty reads is replaced by these:

- A link copied after the reading has looked is taken, whatever the clipboard held: no wait at the start.
- A clipboard that holds text the system keeps closed is waited for, beat after beat, and what it held is not taken once it opens. A copy made while it stays closed is not seen before it opens, and is then taken for what was there: the safe side, as the owner chose.
- A clipboard whose text is empty — a text format with nothing in it, which few programs write — is one that holds text: the turn waits, and the first text copied after it is taken for what was there and not offered.
- A text copied in the instant between the formats' answer and the read of the text is read with that answer: no text before it, so it is offered; one copied before the formats are asked is what was there.
- What Electron's `has('text/plain')` answers is read in its source and held by specs and the E2E suite, where main answers it as it answers the text; the real clipboard is tried by a person, as for the rest of this ADR.

## Amendment — the title of a video's page read when it is taken (2026-11-23, #285)

A video's page taken from the clipboard showed on its "Ready" row as its address, `youtube.com/watch?v=2ciClG5Vh0U`: nothing said what the video was. The owner decided (23 November 2026, #285): **the title is read at once** — when a video's page is added as "Ready", yt-dlp reads the page for its title alone, and the row shows the title instead of the address; this ADR gets an amendment and `vision.md`'s line on whom Scia talks to changes. `v1.0.0` waits for it. The two other ways the issue offered — reading the title only for a row the person looks at, or showing the site and the video's id instead of the address, with no request — were not chosen.

Point 7's "nothing is asked of its host before its Start" is amended for a video's page; for every other ready row it stands. Each point below is the team's design of the owner's decision, but where it says otherwise.

1. **Which rows** (the owner's decision): a link the engine adds `ready` because it is one video's page on a site of `VIDEO_SITES` (point 5). A file, a file host's link and a folder are not read: they keep the name their address gives until their Start. A pasted page starts at once, and its own read names it (ADR 0009, point 7) — but for one added without starting, which is ready and read as a copied one is (#757, 29 December 2026).
2. **What is asked**: the same request a Start makes, of the same program under the same rules (ADR 0009, point 3; `PageReader.readTitle`, `YtDlp`): the build in use, its environment built from nothing in a temporary folder of its own, its readers of known sites only, no restriction worked around, no cookie, configuration, cache or plugin, one video, the address last after `--`. It is told `--print %(title)j` instead of `--dump-single-json`, and prints one line: the title as JSON, every character past ASCII escaped, so that no code page of the system changes it — seen in a run of the shipped build on a page's description saved as a file, with its requests sent to a closed local port. It is also told `--flat-playlist`: a page that turns out to be a list is one request, not one per video. Nothing of the person's is sent: no cookie, no key, no other link.
3. **Its bounds**: 30 seconds (`TITLE_LIMIT_MS`, against a read's 90) and 64 KiB of output (`MOST_TITLE_BYTES`), then yt-dlp is ended with its whole tree, as a read is. A line for each video is a list, and no title. **The title is one line of text** (`titleOfVideo` in `@scia/core`): its control characters and the marks that turn the direction of a text dropped — a title could show `exe.mp4` and be `mp4.exe` — its white space made one space, cut by whole characters to 200 units (`TITLE_MOST_CHARS`) with an ellipsis. The page shows it as text, never as markup.
4. **No more yt-dlp at once than before**: a title is read only while yt-dlp reads fewer pages — titles and the pages read for downloads together — than the queue starts downloads (`maxConcurrentDownloads`); the others wait, in the order they were copied, and are read as the turns free up. A download never waits for a title: the moment its page is to be read and the limit is reached, the newest title being read is stopped — yt-dlp ended with its tree — and waits again, first in line, to be read again from its start. So yt-dlp reads no more pages at once than the queue starts downloads, as before this amendment, but for the moment a stopped title's yt-dlp takes to end.
5. **A Start never waits for it**: a Start, "Start all" and a Remove stop the title being read — yt-dlp ended with its tree — or forget the one waiting, and an answer that lands all the same is kept nowhere. The engine's stop stops every title at its first moment, before it waits for anything, starts none after, and waits, as it waits for a running download, until each yt-dlp it stopped has ended and its folder is removed. The download's own read names the file, as before; until the file is named the row shows the title, and once it is named the file's name says it.
6. **Read once, and kept**: the title is in `state.json` beside the row (`title`), as everything of a ready row is (point 7): a restart shows it and asks nothing. A title that could not be read — the site busy, the video unavailable, no answer in time — leaves the row its address, and is not asked again, nor at the next start; nor is a title whose read had not ended when the engine stopped. A state written before titles loads with none, and so does one whose title no row would show.
7. **The contract**: `Download.title`, the title while the file is not named, else `null`; the contract reads its shape, and the engine holds its bounds.
8. **The log** says `ready_title_read` (with whether a title came) and `ready_title_not_read` (with the reason's code), each with the row's id: never the address, never the title.

The alternative this ADR set aside, "asking yt-dlp about every copied page", stays set aside: `VIDEO_SITES` still decides which links are taken, with nothing asked of the network, and yt-dlp is asked only about a link already taken.

Consequences:

- **One request to the site for every video's page copied, and for whatever its reader asks in turn, also for a video the person never starts.** It is the request a Start would make, a few seconds after the copy; `vision.md` says so.
- A title can take up to 30 seconds, and waits while yt-dlp reads as many pages as the queue starts downloads: on a busy site, behind many copies, or while downloads read their pages, a row shows its address for that long. A title stopped for a download's page is asked of its site again: one more request for that title.
- An engine with no yt-dlp — under plain Node — reads no title: the row keeps its address. So does a ready row kept from before this amendment.
- A file host's link stays named by its address: AllDebrid's `link/infos` gives a name without unlocking a link (#285), and that is not decided.
- The E2E suite cannot read a title: the built app reads pages only with the shipped yt-dlp, which reads only real sites, and a spec reaches none. Specs hold the read against a stand-in for yt-dlp that answers as the shipped build does (`testing/fake-yt-dlp.mjs`); the E2E suite holds the row, from a state that holds a title; a real site's title is seen in the owner's sitting (#89).

## Amendment — a title given a read's time, and a second try (2026-12-02, #399)

On `v1.0.0-beta.57`, installed on Windows, the owner saw a YouTube page's "Ready" row show its link until they pressed Start, and only then its title (#399). On Linux the title came 2 seconds after the copy, with the shipped yt-dlp, and nothing since #285 changed its read. The likely cause, not proven on Windows: the title was given up at 30 seconds and never asked again, while the read for Start has 90. yt-dlp's Windows build unpacks about 30 MB into a new folder at every run, and with an antivirus that scans what it unpacks — worst at the first run of a build the engine has just fetched (ADR 0011) — one run on a person's Windows can take far longer than on Linux or on a CI runner. The owner has no Windows computer any more, so the log of that day cannot be read, and chose to fix the likely cause (2 December 2026): "Correggi il sospetto (Consigliato)" — the title read gets the same time as Start's page read, and a second try.

1. **Its time** (point 3 of #285's amendment): a title is given up at a read's own limit — 90 seconds (`timeoutMs`, `PAGE_READ_LIMIT_MS`) — no longer at 30. Its 64 KiB stay.
2. **A second try** (point 6 of #285's amendment): a title whose first try fails with what waiting can mend — `PAGE_SITE_BUSY`: a 5xx, a 429, no answer in time — is asked once more, after the engine's first wait before a retry, as the engine retries a busy site everywhere (the team's reading: a retry waits, `apps/server/CLAUDE.md`). Any other failure keeps the address at once, and so does a second. A title stopped for a download's page and read again keeps what its first try met. The second try waits its turn, holds it through its wait, and is ended by a Start, a Remove and the engine's stop as a first is.
3. **The log** says, on each try that failed, whether another follows (`again`).

Consequences:

- A title can take up to 90 seconds, and twice that with its second try: a row can show its address that long on a computer where yt-dlp is slow to start. A title holds one of the queue's turns all that time, so the pages copied after it, beyond the queue's limit, wait behind it and show their address longer still; a download never waits for one.
- One more request to the site for a title whose site was busy or did not answer in time.
- A build that stops before it runs — its own error, not yt-dlp's `ERROR:` — is no title, as before, and is not tried again.
- Held by specs, among them a stand-in for yt-dlp whose first run says nothing in its time; not seen on Windows, where the owner's check on an installed Scia stays open (#285's line of the roadmap).

## Amendment — an Instagram post copied (2026-12-02, #451)

A copied Instagram link was offered only as a reel (`/reel/`, `/reels/`, `/tv/`). The owner decided on 2 December 2026, on #208 ("Sì, anche i post (Consigliato)"; [decisions.md](../product/decisions.md#2-december-2026)), that a copied post (`/p/…`) is offered "Ready" too: a post may be a video, a picture or several (ADR 0009, "Amendment — the picture of a post"). Under its user's name (`/<user>/p/…`) too, as Instagram's own pages write it. Its ready row is named as its read names it — its caption's first line, or "Post by <user>". A profile, a tag or a story is no post, and is not offered.

## Amendment — the clipboard on Wayland, read by wl-paste (2026-12-26, #583)

Linux was untried when this ADR was written. On Wayland the owner saw that a link copied in the browser came to the list only once Scia's window was the one in use again, with no notification (26 December 2026, `v1.0.0-beta.101`, COSMIC). Wayland hands the clipboard to the app that has the keyboard, and to a program that speaks a protocol made for clipboard managers: `ext-data-control-v1`, or `wlr-data-control` before it. COSMIC offers both to any app that is not in a sandbox; KDE offers the second up to Plasma 6.4 and the first alone from 6.5 on; the wlroots compositors offer one or both; GNOME offers none. Electron 44 speaks neither. Run as an X11 app it is no better off on COSMIC, which gives X11 the clipboard only while an X11 window has the keyboard.

The owner decided on 26 December 2026 that it is fixed before `v1.0.0`. Point 1 is amended: **on Wayland main reads through `wl-paste`, of the package `wl-clipboard`** (`apps/desktop/src/wayland-clipboard.ts`), where it is installed and the desktop has the protocol; elsewhere through Electron, as before. Points 2 to 8 stand: the switch, what is taken, the digest alone kept once a text is read, the count alone said.

1. **One process while the switch is on**, `wl-paste --type text --watch`, which hands main a line for each text copied, in base64 so that a text is one line. A copy that offers no plain text — a page's picture, which offers its HTML, or files — is no text, a program that has not handed its text over in two seconds is given up on, and a text over 16 MiB is taken for none. Main takes one text at each beat, so links copied faster than the beat are all taken: a text waits for its beat in main's memory, and is dropped when the switch goes off.
2. **No other call of `wl-paste`.** Without the protocol `wl-paste --watch` ends at once, while its other calls open a small window that takes the keyboard for a moment.
3. **What was there at the start is the watch's first line.** The watch says nothing of a picture alone, nor, before `wl-clipboard` 2.2, of an empty clipboard: after three seconds with no line, longer than a text is waited for, there is no text there.
4. **It ends with the switch, and with Scia**, also with a Scia that is killed: `setpriv --pdeathsig` (util-linux) has the system end it with its parent.
5. **Where it cannot run** — no protocol, no `wl-paste`, no `setpriv` — the log says so once in a turn (`clipboard_read_by_electron`, with the reason) and Electron reads: a link copied while another window is in use is then taken once Scia's is again, the last one alone. There Electron says of any clipboard that it holds no text while Scia has not the keyboard, so what was there at the start is asked only once it has.
6. **The `.deb` recommends `wl-clipboard`**, which apt installs with it. The AppImage uses the one the system has.

Consequences:

- `wl-clipboard` speaks `ext-data-control-v1` from 2.3 on: with an older one, Plasma 6.5 or later is of point 5. Ubuntu 26.04 is such a pair, Plasma 6.6 with `wl-clipboard` 2.2.1. Read in the sources of both, not run on KDE.
- With the switch on, every text copied is asked of its program, whichever window is in use: a text offered for one paste alone (`wl-copy --paste-once`) is used up by Scia, as by any clipboard manager.
- A link copied over a picture, or over an empty clipboard with an older `wl-clipboard`, in the first three seconds of the reading is held for what was there at the start, and not taken: on Wayland the amendment of #134 ("no wait at the start") does not hold for it. The same holds under point 5 for a link copied before Scia's window has been in use once, as when another window keeps the keyboard while Scia starts.
- The first update of a `.deb` without `wl-clipboard` has apt fetch it ([ADR 0029](./0029-scia-updates-itself-on-linux.md)): with no network at that moment the update does not go through, and the next start says so.

Set aside: shipping `wl-paste` in Scia's packages, since its author publishes no build of it, and it is under the GPL; speaking the protocol from main through koffi, since a text is handed over as a file descriptor on a socket, which takes a client of Wayland written by hand; `wl-clipboard` as a dependency of the `.deb`, since Scia runs without it and GNOME has no use for it.

## Amendment — an address that ends as a program does (2026-12-30, #802)

Point 5 keeps a link whose last name ends with a program's extension. `.com`, `.js`, `.lnk` and `.url` are among them, for the second press asked before such a file is opened; at the end of an address they are most often a page about a site (`…/whois/example.com`), a page's script or a shortcut, and each became a row nobody asked for. A copied link that ends so is not kept as a file (`NOT_A_FILE_TO_HAVE`); the connected service is still asked about it, and pasted it is added as any link.

## Amendment — a file host's link named by the service (2026-12-30, #805)

The amendment of #285 left a file host's link named by its address. The owner decided on 24 November 2026, on #296 ([decisions.md](../product/decisions.md)): with a service connected it is named at once, from AllDebrid's `link/infos`, as a video's page is read for its title, with one request for each copied link.

1. **What is asked**: `POST /v4/link/infos` with that link alone, by the engine, once the row is in the list. It unlocks nothing and uses no traffic. One link after the other, so that many copied together are not many questions at once.
2. **Of which rows**: every row added ready that the connected service takes, one added without starting (#757) too, as titles are. Not a file host's folder nor a protector's link, opened at their Start (#181), nor what Scia reads itself.
3. **The name is shown as a title is**, with the site beside "Ready", and the row wears the kind of that file. It is a name from a host, made safe like any, and never the file's: the start names that, as before.
4. **Once**: a link the service refuses, or says nothing of, keeps its address, and is not asked again. Start and Remove stop the question.

Consequences: AllDebrid hears of a link the person copied and may never start, at the copy; `vision.md` and `integrations.md` say so. With no service connected nothing is asked. Several links in one request, which the service allows, is left out: the owner asked for one for each, and a link that fails touches no other.
