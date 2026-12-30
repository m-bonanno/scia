# ADR 0009 — The video of a page is found by yt-dlp and downloaded by the engine

- **Status**: accepted; its plan for pieces 2 and 3 — a shipped ffmpeg — superseded by [ADR 0010](./0010-a-stream-made-into-an-mp4-inside-scia.md) and [ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md); points 3, 3a, 4, 6 and 7 amended for the picture of a post below, "Amendment — the picture of a post" (#451); point 3's "one video, never a whole list" amended for a post of several items below, "Amendment — a post of several items" (#208); point 3's "no cookie" amended by [ADR 0034](./0034-the-session-of-a-site.md), points 8 to 10, for the session of a site the person handed over (#673); point 6 amended below for an address refused (#577) and for a busy site (#837); points 5 and 6 amended below them for a visitor's cookies (#882); point 3a's page fetched as it stands amended below for a link that names a file (#851); point 1 amended below for a page whose site refuses Scia (#869)
- **Date**: 2026-11-20

## Context

A link pasted from a site of videos is a page. Until now the engine fetched the page itself and saved its HTML as the file. What the person wanted was the video it plays (#89). Every download manager people compare Scia with reads such a page for its video, at the best quality the site offers.

What a page plays is different for every site, and changes when the site does. yt-dlp is the program that knows it: a reader of its own for each of over a thousand sites, maintained by its project and released every few weeks. It is a program, not a library. Its project publishes a build for each system with the checksums of every file (`SHA2-256SUMS`, signed).

The owner decided, on 20 November 2026, on #89:

- only sites yt-dlp has a reader of its own for, never a guess at an unknown page;
- Scia's own engine downloads, streams included, made into an mp4 as other download managers do;
- ffmpeg is shipped too, for the best quality;
- the yt-dlp that is shipped is brought up to date by Scia at most once a day, against the checksums its project publishes.

The work comes in four pieces, each its own PR:

1. a page whose video is one file, with yt-dlp shipped (this ADR);
2. a video offered only as a stream (HLS), downloaded by the engine and made into an mp4 by ffmpeg;
3. video and sound offered apart, joined by ffmpeg;
4. yt-dlp's daily update.

## Decision

1. **A step after the host answers.** When the host of a link answers a web page (`text/html`, `application/xhtml+xml`), the engine asks a reader of pages for the video it plays, through a port (`PageReader`). `YtDlp` is the adapter of that port. A link that is a file never reaches the reader, and neither does a link a service unlocked (ADR 0005): the service said what it is.
   - _Amended by #869, 30 December 2026:_ the reader is also asked when the host refuses Scia, "Amendment — a page whose site refuses Scia" below.
2. **yt-dlp reads; the engine downloads.** yt-dlp is run once per page, to print what it found as JSON (`--dump-single-json`), and downloads nothing. The engine chooses a format and fetches it as any other file: several connections, the speed limit, pause and resume, the part file, the mark of a downloaded file (ADR 0003).
   - _Amended by #421, 2 December 2026:_ a format whose reader names a request size (yt-dlp's `downloader_options.http_chunk_size`) is asked in ranges no longer than it, one after another on each connection: googlevideo holds a longer range to about twice the video's bitrate ([ADR 0030](./0030-a-video-asked-in-the-ranges-its-reader-names.md)).
3. **What yt-dlp is always told** follows from "Respect the hosts":
   - it uses only the readers of known sites, never its generic one (`--use-extractors default,-generic`);
   - it never works around a geographic restriction (`--xff never`);
   - it reads no cookie, from a file or from a browser (`--no-cookies`, `--no-cookies-from-browser`);
   - it reads no configuration and keeps no cache of its own on this computer (`--ignore-config`, `--no-cache-dir`);
   - it reads one video, never a whole list (`--no-playlist`);
   - it loads no plugin, from beside it or from the person's folders (`--no-plugin-dirs`).

   It is started with an environment of its own, built from nothing: `SystemRoot`, and a temporary folder of its own inside the system's (which main names), made for that run and removed once the process has closed, however it ended — its build unpacks 30 MB there each time and leaves it behind when it is stopped. Never the engine's environment, which holds the API's token. The address comes last, after `--`, so an address that begins with a dash is not an option.
   - _Amended by #174, 26 November 2026, the team's:_ a run's folder that cannot be removed — a process of yt-dlp's that no tree reached still running from it — no longer changes what became of the read: it is logged and left, and removed at the engine's next start, before any read. Its removal is tried again whole for a second and a half, inside the wait main gives a quit. Each run's folder is still made by `mkdtemp` in the system's temporary folder, named for the profile by a hash of the profile's folder, so that what one engine clears at its start is never another Scia's read; and a start removes only a folder of that name this account made, checked before it is removed, never a link or another account's folder, which on Linux another user of the computer could make and change while it is removed.
   - _Amended by #938, 30 December 2026, the owner's:_ where the computer has certificates of its own ([ADR 0043](./0043-the-certificates-the-computer-trusts.md)), a run is given one list with yt-dlp's own and the computer's, since yt-dlp reads one list and never two. It is told `--compat-options no-certifi`, started with `SSL_CERT_FILE` naming the list, and runs in its temporary folder, where the list is written for that run and removed with it. The three go together or not at all: the option alone would have the system's list take the place of yt-dlp's. yt-dlp's own is read out of the very program that is about to run, so a build taken by an update brings its own. When the computer's list or the program's cannot be read, the run is told and given what it always was.

3a. **What yt-dlp says, and what follows.** Only its `ERROR:` lines are read; its warnings name formats it passed over, not why it stopped.

- A site it does not know: the page is fetched as it stands, as before — but where its link names a file (#851, the last amendment below).
- **A page of a site it knows that plays no video** — a book, an image, a collection, an audio track — said in its own words (`opening play-av tag not found`, archive.org's; `No video formats found`, its own when a site gives no format), or a page whose every format is sound alone — no picture, as the site says, or a container of sound with no codec of picture named (yt-dlp gives an archive.org audio item as one mp3 with no codec named): **the page is fetched as it stands, as before** (#89, "every other page is fetched as it stands"; decided by the author while the owner was away, written on #89, the owner's to reverse). Only those signals lead there, read from what yt-dlp gave before the containers Scia lists are kept: a video in a container Scia does not list fails with `PAGE_FORMAT_UNSUPPORTED`, a page with no format at all with `PAGE_UNREADABLE`, and an error no rule knows stays a failure — never an HTML page saved where a video was asked for.
- A site that is busy — 5xx, 429, a timeout — `PAGE_SITE_BUSY`, whose sentence says to try again later. A protected video `PAGE_DRM`; one the site will not play here `PAGE_UNAVAILABLE`; a list of several items `PAGE_PLAYLIST`; anything else, a reader that could not start or said nothing Scia understands, `PAGE_UNREADABLE`, with no remedy offered.
  - _Amended by #208, 2 December 2026, the team's, on the owner's decision of that day on TikTok:_ a page its site shows only to a signed-in person is `PAGE_SIGN_IN`, whose sentence says so and offers no remedy. It is told by the hint yt-dlp's `raise_login_required` ends every such refusal with — `for the authentication` where a site is read with cookies, `account credentials` where it takes a password — since the readers' own words differ site by site: TikTok's sign-in on every video page, Instagram's empty answer to a visitor with no session, YouTube's age check, each seen in a run of the shipped build 2026.11.23. The words of a video or an account that is private, removed or not in this country are read first and stay `PAGE_UNAVAILABLE`, though they end with the same hint: signing in alone does not show them — YouTube's "Private video. Sign in if you have been granted access", TikTok's "You do not have permission to view this post", Instagram's "only available for registered users who follow this account". A rate limit is `PAGE_SITE_BUSY`, read first, though Instagram's names a login page. Scia signs in to none of them and reads no other road to the page (CLAUDE.md, "Respect the hosts"); the person's own session is #210.
  - _Amended by #639, 27 December 2026, the owner's words:_ a check that tells a program from a person — YouTube's "Sign in to confirm you're not a bot", a captcha — is `PAGE_ROBOT`, read before a video that is not shown and before the hint of a sign-in, which ends most of these too. Its sentence says that the site took Scia for a robot, and to try with a VPN turned off. Scia solves none of them.

4. **The choice** (`chooseMedia`): among the formats that are one file over http(s) with picture and sound and no DRM, an mp4 with the most lines of picture; another container only when the site offers no mp4 that way; between equals, the later one the site lists. An mp4 is what the owner asked for, and what every player opens: in the run of this piece, archive.org offered a 304-line `.ogv` beside a 240-line `.mp4`, and the `.ogv` does not open in the system's player. What a site says is checked where it enters, against the contract: a container is one of the containers of a video Scia knows (`VIDEO_CONTAINERS` in `@scia/core`) — never an audio file, a document or a program — and a height a positive whole number or nothing. A video offered only in forms the engine does not fetch yet — a stream, or picture and sound as two files — fails under one code (`PAGE_FORMAT_UNSUPPORTED`) whose sentence is true of both. A protected video is never downloaded (#8).
   - _Amended by #99, 23 November 2026:_ a picture and its sound offered apart are taken too, joined into one mp4 inside Scia ([ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md)): an mp4 picture in H.264 or AV1 and an AAC sound, the pair ranked by its picture's lines, one file first at equal lines. A format of sound alone now enters in a container of sound, used only as the sound of a pair. `PAGE_FORMAT_UNSUPPORTED` is left for DASH and for picture and sound apart in forms Scia does not join.
   - _Amended by #239, 28 December 2026:_ a webm of more lines than any mp4 is taken over it, one file or a pair ([ADR 0040](./0040-a-webm-of-more-lines.md)).
   - _Amended by #875, 30 December 2026:_ the picture of a silent video is taken alone, where its site says that the video has no sound — Instagram, whose reader gives what the site says; no other reader is known to.
5. **The video is asked for with the headers its site gave** (its user agent, its referrer), and with no other — not the page the link was on. Of a site's headers, what a client chooses for itself or what concerns the connection (`Range`, `Accept-Encoding`, `Host`, `Cookie`, …) is dropped, and `Accept-Encoding: identity` is always sent last.
   - _Amended by #882, 30 December 2026, the owner's:_ the host of a page's video is sent the visitor's cookies too: those yt-dlp names for it (`cookies` of a format) when it read the page with no session, those the site gave and those yt-dlp's reader of the site added, each to the addresses it is for, a redirect's included. niconico signs its files with one. One seen to pass an access control, such as a legal age verification (#328) or a geographic restriction, is no longer sent, and gets an issue of its own; none is seen today. Never sent to it: a cookie of the person's browser, or of a session handed over. A `Cookie` among the headers is still dropped. A cookie with no leading dot goes to its exact host alone, as a browser sends it. Two known costs: a site whose video needs such a cookie on a host under its own stays out, and so does one that signs its pieces or its key with a cookie that does not match the video's own address, which yt-dlp does not name.
6. **What was chosen is kept** in `state.json`, as one value read whole or not at all (`video`: its `media`, and the `source` its site gave, address and headers): the video's address is used again after a pause and after a restart, and the page is read again after a failure, because a site's address of a video expires. Read again for a download whose name is final, it keeps the container that name carries, or fails. The download keeps a mark of its own that it is a page's video (`fromPage`), which survives a `video` refused at load — a container a later version no longer takes — so that the page is read again for it, never fetched into its file. The address of the video is never in an answer of the API and never in a log; the row shows its container and lines of picture ("MP4 1080p"), and when the address has stopped working, says that trying again reads the page for a new one.
   - _Amended by #882, 30 December 2026, the owner's:_ the visitor's cookies are kept in `source` with the address, and in no answer and no log either. A restart uses them with no new read; a host that refuses the video, as once they expired, has its page read again, as for an address refused. `source` is removed when the download finishes or fails, and the cookies with it: one may last for years, and a row stay for good. Retry reads the page again, as before.
7. **The file is named after what the site calls the video**, made safe like any name from a host (a slash in a title is a character, not a path), with the container's extension.
8. **yt-dlp is shipped, fixed by version and checksum.** `apps/desktop/scripts/fetch-tools.ts` fixes the version and the sha256 of each system's build. The file is fetched at build time, as electron-builder's `beforePack` hook for the system being packed and by `npm start` for this computer, and refused unless its bytes match. Builds go in the installer under `resources/tools/`. Main gives the engine its path (`SCIA_YT_DLP`). An engine whose yt-dlp is named and missing, or one with none named (plain Node, `npm run dev`), fetches pages as they stand.
9. **Its licence travels with it.** yt-dlp's code is released under the Unlicense; the builds its project publishes bundle Python and other libraries and are distributed under the GNU GPL, version 3 or later. The installer carries the licence's text and where the source is (`resources/third-party/yt-dlp/`). yt-dlp is shipped unchanged, as a separate program Scia runs, so Scia's own licence is not changed by it.

### Against what ADR 0001 said of aria2

[ADR 0001](./0001-electron-and-a-local-engine.md) rejected aria2 as "an external binary to ship, update and supervise per platform", one that would keep its own state and decide how segments are reported. yt-dlp is such a binary, and is taken for a narrower job:

- **it holds no download**: no state of its own, no segment, nothing to report; it says what a page plays, and the engine does the rest;
- **it is shipped** by version and checksum per system (point 8), and **updated** by piece 4;
- **it is supervised per page, not per run**: started for one page, given up on after 90 seconds or when the download is paused or removed, and never kept running. When it fails or is missing, a page is still a page: it is saved as it stands, or its row says why not.

### Against the vision's "the app talks to the servers it downloads from"

`docs/product/vision.md` lists whom the app talks to. yt-dlp adds requests that are not the app's own downloads: to read a page it asks the page's site — the address the person pasted — and whatever that site's reader asks in turn to find the video (its player, its own API, the host of its files), which can be hosts the person never named. It sends nothing of the person's: no cookie, no key, nothing of other links, and no address a restriction would need. The vision's line is amended in the same change to say so.

## Alternatives considered

- **yt-dlp downloads too**: one program for everything, but the download would be outside the engine: no segment bar, no shared speed limit, no pause that keeps the bytes, a second way of writing files. Not chosen by the owner.
- **Readers of sites written in Scia**: every site, by hand, forever behind the sites themselves.
- **yt-dlp's generic reader for every page**: it guesses a video in any page, including pages the person never meant as one. Not chosen by the owner.
- **yt-dlp fetched on first use instead of shipped**: a smaller installer, but a first video that waits on a download of 22 MB, and an installer that does not work offline.

## Consequences

- The installer grows by yt-dlp's build: 22.5 MB on Windows.
- Reading a page starts a process, and that is the wait before the first byte. Timed on the owner's Windows computer on 20 November 2026, against archive.org: from adding the link in the real app to the first byte of the video, 6.3 and 7.2 s (two runs of this piece), of which the shipped yt-dlp alone, run with the engine's options, took 2.2 to 4.8 s on video pages and about 2.5 s on pages where it stops at once (the reviewers' runs). More on a slow site; the row says "Connecting…" meanwhile.
- yt-dlp sends its own requests to the site of the page, and to what that site's reader asks, with its own user agent. The README and the vision say so.
- A site that changes faster than the shipped yt-dlp breaks until the next release of Scia, until piece 4 lands.
- A video offered only as a stream, or with picture and sound apart, fails until pieces 2 and 3 land, with a sentence that says Scia cannot download it yet. Many large sites of videos offer their best quality as picture and sound apart, beside a lower one as one file: until piece 3, Scia takes the one file, and the row says its lines of picture.
- Linux has a build fixed and fetched (`yt-dlp_linux`); like everything on Linux, it is untried (#13).

## Amendment — the picture of a post (2026-12-02, #451)

The owner asked that an Instagram post download what it shows: its video, or its picture when the post is one (#208). yt-dlp's reader of Instagram stops at a picture post (`There is no video in this post`). Told `--ignore-no-formats-error`, it prints the post with no format and its picture as `thumbnails`, every size the site offers, smallest first. yt-dlp's maintainers name that as the way to get such a post, and say pictures are not yt-dlp's to support (yt-dlp/yt-dlp#17133). Told to every site, the same option turns many of the refusals point 3a reads — a private, age-checked or protected YouTube video — into warnings, which Scia does not read. So it is told to no site but those listed. The team's, on the plan of #208, which the owning session approved on 2 December 2026.

1. **The sites whose post may be a picture are data** (`POST_SITES`, `apps/server/src/post-sites.ts`): a host, or a name under it, and the name yt-dlp gives its reader. Instagram alone today.
2. **What yt-dlp is told** (point 3): `--ignore-no-formats-error`, beside what it is always told, for a page of such a site only — at a read and at a ready row's title. Instagram's reader calls on it for one case: a single post whose answer has no format (`instagram.py`, `if not is_playlist and not info_dict.get('formats')`), a picture post's — or a video post's given without its video. Its other refusals are `ExtractorError`s and stay `ERROR:` lines, read as point 3a says. Every other site is told exactly what it was.
3. **The picture** (points 3a and 4): a post with no format, of such a site's reader, is its last thumbnail, in an image container Scia knows (`IMAGE_CONTAINERS` in `@scia/core`: jpg, jpeg, png, webp, gif, avif, heic) named by its address's path — another is `PAGE_FORMAT_UNSUPPORTED`, none `PAGE_UNREADABLE`. It is fetched as a one-file video is, with the headers the site gave. A post with formats never takes its thumbnail, nor does one whose address can only be a video's (a reel: `/reel/`, `/reels/`, `/tv/`, kept with the site in `POST_SITES`) — each is `PAGE_UNREADABLE`, nor does a page of another site: a picture of a known site's page with no video is still fetched as it stands, or refused, as point 3a says. An image is never taken from yt-dlp's own formats, whose containers are a video's or a sound's (`toFormat`); `chooseMedia` takes an image only when a page offers nothing else.
4. **What is kept and shown** (point 6): `media.ext` takes an image container, in the API and in `state.json`; the row shows it with no lines ("JPG"). An older version that reads such a state refuses that `video` and reads the page again (`fromPage`), as for any container it does not know, and never fetches the page into the file.
5. **Its name** (point 7): a post of such a site is named after its caption's first line, or "Post by <user>" with none — its reader calls every post "Video by <user>", a picture too. Its video post is named the same way, and so is its ready row (the product designer, on #208's plan).

Consequences:

- A page of Instagram is read with one option more; held by specs that the option is there for it and nowhere else, and that each of #450's refusals of Instagram still says what it said.
- A picture's address expires as a video's does: a retry reads the post again.
- Instagram's answer to a visitor with no session does not say whether a post is a picture or a video. Seen on 2 December 2026, a picture post and a video post alike came with no `duration`. So a post at `/p/…` that is a video, given without its video, would download its cover as the post, named after it: none was seen; the product manager accepted it on #452's review; a reel's address is never taken so.
- A carousel of several items is still `PAGE_PLAYLIST` until #208's third PR (below, "Amendment — a post of several items").

## Amendment — a post of several items (2026-12-02, #208)

An Instagram post can hold several pictures and videos, a carousel. yt-dlp's reader of it prints such a post as a list (`_type: playlist`), even when told `--no-playlist`: one entry per item, each with its own id, its place (`playlist_index`) and its formats or its picture, none with an address of its own — every entry's page is the post's. The owner asked that a post download what it shows (#208), and its plan asked for every item. The team's, on that plan, which the owning session approved on 2 December 2026.

1. **What is one video** (point 3): a list of a site of `POST_SITES` read by that site's reader is a post of several items. Any other list stays `PAGE_PLAYLIST`, whose sentence says the page holds several items, not one, and that Scia cannot download them from that link yet.
2. **Its items** (`PagePost`, `postOf` in the adapter): each item is read as a post of one is — its video's formats, or its picture (the amendment before this one) — and keeps its id and its place. An item that cannot be taken keeps why (`PAGE_FORMAT_UNSUPPORTED`, `PAGE_DRM`, …) and fails on its own row.
3. **Opened as an album is** (ADR 0024, point 2; `DownloadManager.#openPost`): the post's row leaves the list, and its items take its place, in a folder named after the post — the first free name beside it — grouped when there are two or more (#214). Each item is a download of the post's link with its item kept (`postItem` in `state.json`, none in a state written before) and what the read chose for it, so it is not read again until a retry. Read again, the post gives back that item by its id, never another; an item no longer there fails `PAGE_UNAVAILABLE` on its own row — the site no longer shows it — and one still refused with its own code. A pause, a removal or a shutdown while the post is read opens nothing (#453, round 1).
4. **Names** (point 7): `<place> <post name>.<ext>`, the place first and padded to the count's digits, two at least ("01 Golden hour.jpg"): rows cut a long name at its end, and a folder sorted by name keeps the post's order (the product designer, on #208's plan).
5. **A ready row** (ADR 0012): a copied post of several items is named after the post, read from the line yt-dlp prints for the list itself, last (`--print playlist:…`).

Consequences:

- A post of several items is read once to be opened, and once more for each item retried.
- A video item given without its video, at a post's `/p/` address, downloads its cover, as a post of one does (the amendment before this one).
- An older version that loads a state with `postItem` drops the field: it downloads the item it was given, and fails `PAGE_PLAYLIST` if it reads the post again; never the page saved as the file.

## Amendment — an address refused is asked again by itself (2026-12-26, #577)

YouTube gives, at times, an address that answers its first byte and refuses every other request with a 403: on 26 December 2026, 2 of 5 for the sound of one video, asked outside Scia as yt-dlp 2026.10.26 gave it, and 1 of 8 as 2026.12.12 gave it, in one connection as in eight. The person had to press Retry for a page Scia could read again by itself.

1. **When** (point 6): the address of a page's video — a file, a picture, a sound or a stream's piece — refused with a 403 or a 410 has its page read again in the same run, once. Refused again, the download fails as before, and trying again reads the page anew. An item of a post waits for the person, as any other failure does: each item reads the whole post.
2. **What it keeps**: the bytes on the disk, as a retry does. A picture already fetched is not fetched again for its sound.
3. **What it says**: the row stays the one of a download under way; the log says `page_read_again`, never which page.

Consequence: a site that refuses Scia for good is asked twice for one attempt of the person's, not once.

## Amendment — the page of a busy site is read once more (2026-12-30, #837)

A file whose host is busy for a moment is asked for again by the engine, and so is the title of a ready row ([ADR 0012](./0012-links-taken-from-the-clipboard.md), #399). The page of a video failed at its first busy answer, and the person had to press Retry.

1. **When** (point 6): a read that ends in `PAGE_SITE_BUSY` — a 5xx, a 429, no answer in time — is made once more in the same run, after the engine's first wait before a retry. Busy again, the download fails as before. Not for a site that keeps anonymous readers out for a while, which a session opens and no wait does (ADR 0034), nor for an item of a post, each of which reads the whole post.
2. **What it says**: the row goes on saying that the page is being read; the log says `page_read_again`, never which page.

Consequence: a page that says nothing in its time holds its place among the downloads for two reads of that time, not one; and where a session is lent and the site is busy at that read, both reads — as anyone, then with the session — are made twice.

## Amendment — a page in the place of a file (2026-12-30, #851)

A page Scia finds no video in is fetched as it stands (point 3a). So a link to `film.mkv` whose host answered a page — an expired link, a sign-in, "too many downloads" — ended "Completed" with that page saved as `film.mkv`. The owner decided that such a download fails and says why.

1. **When**: a page fails the download (`WEB_PAGE`, not retried by itself) when a file of a known kind was expected — a video, music, a picture, an archive, a document, a program. It is checked last: a video in the page, a refusal of its reader and the file its host gives to a program (#867) all come first, as before.
2. **What was expected** is read from the names the file would be saved under. A name that came with the download is the only one that counts: the browser's, or a magnet's for its file. Otherwise the host's `Content-Disposition`, the end of the address and of the one it was redirected to, and the name the file already has. At the end of an address, `.com`, `.js`, `.lnk` and `.url` name no file: `example.com` is a site. A name of no known kind, `page.html` or `sample.bin`, leaves the page saved as before.
3. **The content decides, not what its host declares.** Some hosts send a real film as `text/html`. The first 4096 bytes are asked for, only when the host says a page and a file was expected: bytes that are not a page's are the file, which downloads and goes on from its bytes as any file does.
4. **The bytes on the disk are kept.** A paused file whose link now answers a page fails, and Retry goes on from them once the link gives the file again.
5. **What it says**: "This link opened a web page, not the file. Open the link in your browser to see why."

Whose decisions they are is in [`decisions.md`](../product/decisions.md), 30 December 2026.

Consequences: the page of a picture, such as a wiki's `File:photo.jpg`, fails where it was saved; so does a file that is made of HTML under another kind's name, when its host declares it a page. Not covered: a video, a sound or a picture Scia found in a page, whose own address answers a page later, and a page that comes after the host's first answer of a run.

## Amendment — a page whose site refuses Scia (2026-12-30, #869)

VK sends Scia round in a circle, and BiliBili answers it a 412, where a browser is shown the page. The download failed with the site's refusal, and yt-dlp, which reads both sites, was never asked. The owner decided that it is.

1. **When** (point 1): the first question about a link answered with a 403, a 412, a 429 or a redirect Scia cannot follow — one too many, or to an address that is missing, not valid or not `http(s)` — has its page read by yt-dlp. Any other answer (401, 404, 410, 451, a 5xx), a host that does not answer and a certificate that is not valid do not. Nor does a link of a service, of Google Drive or of Bunkr, a file half downloaded, a story of Instagram or a post of LinkedIn: their readers are Scia's own, and would take the person's session, or another name, to the site that has just refused.
2. **At a 429, yt-dlp is asked at the first one**, before Scia's other attempts. When it finds nothing, they go on as before, the same number at the same waits.
3. **Once in a run.** A page answered at a later attempt is not read again. The second read of a busy site (#837) and of a video whose address is refused (#577) hold here too.
4. **What it says.** A video found downloads as any page's. A reason yt-dlp knows is the row's. When it finds nothing, or cannot say why, the row says the host's own answer, as before, which says more than "could not read"; the log keeps yt-dlp's words.
5. **A yt-dlp that said nothing counts as none**: it did not start, ended with no word of its own, ran out of its time, or had no folder for its run. The log says `page_not_read`, never which page. One that ran out of its time is not run a second time for a refused link.
6. **A page already known to play a video** is read whatever its host answers, and its row says what yt-dlp says, as before.
7. **The other downloads of the host.** The refusal ends the wait of those that wait for it (#724) as it comes, not once the page is read. A download refused with a 429 beside another of its host goes back to the queue (#579) also when yt-dlp says that the site is busy.

Scia does nothing more of its own to get past the refusal: it tries no other name, header, cookie or address, and solves nothing. yt-dlp is told what it is told at any read, and a session goes to it only under ADR 0034.

Consequences: a link that stays refused takes the 3 to 4 seconds of a yt-dlp that does not know its site to fail, and more on a slow computer. A site that has just said "too many requests" to Scia is asked at once by yt-dlp. Whose decisions they are is in [`decisions.md`](../product/decisions.md), 30 December 2026.
