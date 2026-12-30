# ADR 0014 — A magnet goes to the connected service, and comes back as downloads in its folders

- **Status**: accepted; point 3 amended for a magnet of one file ([amendment](#amendment--a-magnet-of-one-file-goes-straight-into-the-download-folder-2026-11-23-150-283)) and for the torrent's own folder ([amendment](#amendment--the-torrents-own-folder-is-the-magnets-2026-12-26-615)); amended for a `.torrent` file ([amendment](#amendment--a-torrent-file-is-another-way-in-2026-12-26-597)) and for a failed magnet given again ([amendment](#amendment--a-failed-magnet-given-again-is-tried-again-2026-12-30-842))
- **Date**: 2026-11-21

## Context

Scia is not a torrent client. A magnet arrives only through a debrid service that turns it into links ([`vision.md`](../product/vision.md)).

On 21 November 2026 the owner asked for this, and decided how it works (#137):

- a magnet pasted into Scia goes to AllDebrid at once, with nothing else to press;
- once AllDebrid has the files, Scia downloads all of them by itself, in a folder named after the magnet, with the magnet's sub-folders rebuilt — the way JDownloader rebuilds them from what AllDebrid gives.

AllDebrid's documentation (https://docs.alldebrid.com, "Magnet", read on 21 November 2026) describes three endpoints.

- `POST /v4/magnet/upload` takes `magnets[]` and answers each magnet on its own: its `id`, `name`, `size` and whether it is `ready`, or a refusal of its own.
- `POST /v4.1/magnet/status` answers where every magnet of the account is:
  - a `statusCode`: 0 to 3 while AllDebrid fetches the magnet, 4 when it is ready, 5 and above when it failed;
  - what AllDebrid has of it so far, and how fast it is fetching.
- `POST /v4/magnet/files` takes `id[]` and answers a ready magnet's files as a tree:
  - a folder is `{ n, e }`;
  - a file is `{ n, s, l }` — its name, size and link;
  - the link is one of AllDebrid's own (`alldebrid.com/f/…`), unlocked like any hoster's link.

The documentation says this tree "keeps the original magnet folder tree".

AllDebrid's help page on magnet folders (https://faq.alldebrid.com/en/tools/magnet-folder-structure/) says something more. When AllDebrid processes a magnet, some of its files may be packed into a `.rar` while others stay apart. JDownloader keeps the original folders by reading the magnet's "external download" link (`https://alldebrid.com/getMagnet/…`).

## Decision

1. **A magnet is not a download.** It is an entry of its own: `Snapshot.magnets` (`magnetSchema` in `@scia/contracts`), kept in `state.json` as `magnets`.
   - An older state loads with none.
   - A state whose magnets a later version cannot read loses its magnets, never its downloads.
   - The queue, the download task and the statuses of a download are untouched.
   - A magnet's entry says three things:
     - its name: the service's name for it, or the name the magnet carries, or its hash;
     - where it is: `sending`, `fetching` or `failed`;
     - what the service has of it, and how fast.
   - The magnet link itself crosses no answer of the API, and no log.
2. **The engine watches magnets at one pace** (`MagnetWatch`, `apps/server/src/magnet-watch.ts`), through a port, `MagnetService` (`magnet-service.ts`). `Integrations` is its adapter, with the key of the connected service.
   - Magnets pasted together are sent in one request.
   - While any magnet waits, one request every five seconds asks where all of them are. That is far below AllDebrid's limits of 12 requests a second and 600 a minute.
   - A magnet pasted while a turn runs is sent as soon as that turn ends, not a whole pace later.
   - Nothing is asked while no magnet waits, and nothing at all once the engine stops.
   - The service's id for a magnet is kept the moment the service gives it. So a restart goes on waiting for a magnet it had sent, and never sends that magnet again.
3. **A ready magnet becomes downloads.**
   - The trees of every magnet ready in a turn are read in one request to `/v4/magnet/files`, and each file becomes a download:
     - `via: alldebrid` is set from the start, so its link is unlocked through the service like any hoster's link, and is never fetched as it stands;
     - its folder is the download folder of the moment the magnet was pasted, then the magnet's name, then the folders the tree puts it in (`magnetFolders` in `@scia/core`);
     - when a file, not a folder, already stands under the magnet's name, the magnet's folder is the first free name beside it; a folder of that name is shared, as its files take free names inside it;
     - its name is the tree's (`nameKept`), not the one its link's host gives.
   - Every folder and file name is a name from a host: it goes through `sanitizeFileName`. So `..`, a slash, a drive or a device name cannot climb out of the magnet's folder or name anything else.
   - The magnet then leaves the list.
4. **Scia reads the tree of `/v4/magnet/files`, not `getMagnet`.** The tree is the API's own answer, documented, and carries each file's folders. `getMagnet` is a page of AllDebrid's site, made for JDownloader, with no documentation. A file that AllDebrid packed into an archive arrives as that archive; unpacking it is M4's.
   - The tree is held to bounds: 32 folders deep, 100,000 files at most, and every link an http address. A tree beyond them, or one Scia cannot read, fails its magnet `MAGNET_UNREADABLE`; an empty tree fails it `MAGNET_FAILED`.
5. **A magnet that cannot go anywhere says so.**
   - With no service connected, a magnet fails `SERVICE_NEEDED`, and its sentence names AllDebrid and where to connect it.
   - The service's refusals have codes of their own (`MagnetFailure` in `@scia/core`):
     - a magnet it does not take (`MAGNET_INVALID`);
     - too many magnets for the account (`MAGNET_LIMIT`);
     - too large (`MAGNET_TOO_LARGE`);
     - one it could not fetch, or no longer has (`MAGNET_FAILED`) — also each end the documentation lists for a magnet it took and could not finish: not started in 20 minutes, more than 72 hours, removed from the hoster, processing or upload failed, an internal error;
     - one whose files it lists in a way Scia cannot read (`MAGNET_UNREADABLE`).
   - It also takes the refusals a key or a network meets, as a link does.
   - A service that cannot be asked for a moment does not fail a magnet: the row says Scia could not ask, and the next turn asks again.
   - A code Scia does not know, said of one magnet — at its upload or of its files — fails that magnet `SERVICE_UNAVAILABLE`, and so does a magnet the service leaves out of its answer, or whose state it writes in a way Scia cannot read: an answer Scia does not understand would be asked again for ever.
     - _Amended by #911, 30 December 2026:_ a magnet left out of the answer about files, or whose state Scia cannot read, fails only after about a minute of such answers, twelve in a row at the pace of the turns: one a paste starts at once does not count. Until then its row says Scia could not ask. A code Scia does not know still fails the magnet at once.
   - Retry sends a failed magnet again. _Amended by #913, 30 December 2026:_ it is not offered where the same magnet would fail the same way: `MAGNET_INVALID`, `MAGNET_TOO_LARGE` and `MAGNET_UNREADABLE` (`canRetryMagnet` of `@scia/core`). The magnet pasted again is still sent again. Remove stops Scia waiting for it; the service keeps it, as it keeps anything the account added elsewhere.
6. **The routes are for the app's token alone** (ADR 0002): `POST /magnets` with `{ magnets }`, `POST /magnets/:id/retry` and `DELETE /magnets/:id`. _Amended by #769, 29 December 2026:_ `POST /magnets` is the extension's too, for a magnet right-clicked in the browser.
   - The page finds magnets in what is pasted or typed (`extractMagnets` in `@scia/contracts/links`).
   - What main reads on the clipboard is unchanged: #139 is to change that.

## Alternatives considered

- **A magnet as a download record.** Rejected: it would add a status the queue must skip, a row with no part file, and a pause that means nothing. Its files are the downloads.
- **The magnet's `getMagnet` link, read as JDownloader reads it.** Rejected for point 4.
- **Asking about each magnet by its id.** Rejected: one request for all of them is one request however many are pasted.
- **Deleting the magnet on AllDebrid when its files are downloaded, or when it is removed.** Not now (#137, "Out of scope"): the account's magnets are the person's. The side panel of #138 lists them. (From #594 the page of the account deletes one when the person asks there; "Remove" here still does not: [ADR 0032](./0032-the-alldebrid-page.md).)

## Consequences

- With a magnet waiting, Scia asks AllDebrid about the account's magnets every five seconds. The answer lists every magnet of the account; Scia keeps only its own.
- A magnet that AllDebrid has already fetched is ready at once: its files are downloads within one turn.
- A magnet's files are as many downloads as it has files, queued like any others under the limit of downloads at once.
- A magnet pasted again while it is in the list is not added twice. One whose files are already downloads is sent again: the service has it, and its files arrive again under free names beside the ones already there.
- The real service is the owner's to try: the simulated one (`apps/server/src/testing/alldebrid-server.ts`) answers as the documentation says. Two things are unproven against AllDebrid itself: that its `alldebrid.com/f/…` links unlock as the documentation's integrations say they do, and that a file it packed into an archive is listed as that archive.
  - _Seen on 26 December 2026, on `v1.0.0-beta.111` and `v1.0.0-beta.112` (#617):_ these links unlock and download, with the owner's account. An archive was not met.

## Amendment — a magnet of one file goes straight into the download folder (2026-11-23, #150, #283)

The owner decided (21 November 2026, #150): a magnet of one file goes straight into the download folder, with no folder of its own. `v1.0.0` waits for it.

Point 3 is amended for a magnet whose tree lists **one file**:

- its download's folder is the download folder of the moment the magnet was pasted — or taken from the account — and nothing under it: neither the magnet's name nor the folders the tree puts the file in;
- its name is still the tree's, through `sanitizeFileName` (`nameKept`), and takes a free name when one of its name is already in that folder, as any download's does.

A magnet of two files or more is as point 3 says. A link that opens into one file was already that download, in the download folder itself (ADR 0025): the two now agree.

The field names magnets only while a service is connected (the owner, #150): its placeholder says "Paste links or magnets" then, and "Paste one or more links" otherwise, as the page last learned it — when the engine is reached and whenever Settings closes, as the panel of the account's magnets does (ADR 0016).

## Amendment — a `.torrent` file is another way in (2026-12-26, #597)

The owner, 26 December 2026 (#591): a `.torrent` file dropped anywhere on the window, or chosen from a button of the AllDebrid page ([ADR 0032](./0032-the-alldebrid-page.md)), goes to AllDebrid as a pasted magnet does. One opened from the system takes the same road ([ADR 0033](./0033-torrent-files-opened-from-the-system.md)).

Scia is still not a torrent client: of the file it reads the name and the hash of its `info`, and nothing in it is contacted.

The team's:

- **The row is a magnet's.** Its name is the torrent's, cut to what a row shows, until AllDebrid says one — its hash, for one with no name, as for such a magnet —, and points 2 to 5 hold for it. A torrent already in the list is one row, whichever way it came: the hash of a file is the hash a magnet names, in either of the ways a magnet writes it.
- **The engine reads the file, not the page** (`torrent-file.ts`): the page looks at the ending and the size alone, and sends the bytes, `POST /magnets/torrents`, one file a request, with the app's token. So a file Scia does not take stops none of the others. One that is not a torrent is `422 NOT_A_TORRENT`; one over 10 MB is `413 TORRENT_TOO_LARGE`. The parser is a few lines of Scia's: a dependency for two fields would be one more reader of hostile files to keep up with. It holds nesting and lengths to bounds.
- **The file is kept until its row leaves**, as `torrents/<hash>.torrent` in the engine's folder: Retry, and a restart before AllDebrid took it, send it again. `state.json` names it by its hash and holds none of it, as the whole of it is written at every change. It is on the disk before its row is, and a file no row names is removed as a row leaves and at each start. A row whose file is gone fails `TORRENT_LOST`, and says to add it again.
- **Sent one a request** (`POST /v4/magnet/upload/file`, https://docs.alldebrid.com, "Upload torrent", read on 26 December 2026), within the pace that changes of the account keep: a hundred files of ten megabytes are not one request. AllDebrid's refusals are the ones it has for a magnet, whether it says them of the file or of the request. They go up beside the questions about the magnets: ten megabytes on a slow line take minutes, and nothing else waits for them.
- **A file AllDebrid answers nothing about fails after three attempts**, and the others go on: its front can refuse a request for its size before AllDebrid reads it, and ten megabytes are not sent every five seconds for ever. While AllDebrid answers nothing at all, asked where the magnets are, every file waits for it, as a magnet does.
- **AllDebrid is told the hash as the file's name**, not the name the person's file has. No log says either: a line has the size, or a count.
- **A file dropped on the window opens nothing**, whatever it is: without this Chromium leaves the page for it. Main already refused such a move; now none is asked. An image dragged from a page of the web is a file and its address at once: it is left to the page, as any link dragged is.
- **An older Scia installed over this one** (Linux, [ADR 0027](./0027-scia-on-linux-its-packages-and-their-sandbox.md)) does not know `torrent`: it leaves such a row "Sending", and drops the field as it writes the state. This one, back, says that the file of such a row is gone. A row failed `TORRENT_LOST` is a word the older one cannot read, and it loses the magnets it was waiting for, as its state of magnets has always done; from now on such a word costs its row the reason alone.

Not chosen: a magnet made of the file's hash and trackers, which would need no upload. A torrent from a private tracker is not found by its hash.

## Amendment — the torrent's own folder is the magnet's (2026-12-26, #615)

Seen with a real account on `v1.0.0-beta.111`: AllDebrid's tree starts with the torrent's own folder for some magnets of several files, and not for others. Scia made a folder of the magnet's name, then that one inside it, `Sintel/Sintel/`.

Point 3 is amended: when every file of the tree is under one folder of the magnet's name, that folder is the magnet's, and is not made again. One of that name that holds only some of the files, or one of another name, stays where the tree puts it. What was already downloaded stays where it is.

## Amendment — a failed magnet given again is tried again (2026-12-30, #842)

A magnet pasted again while it is in the list is still not added twice. If its row had failed, giving it again is a Retry of that row: a magnet pasted with no service connected, and pasted again once AllDebrid is, stayed failed with nothing said. It goes to the folder chosen with it, when one was, else to the one the row had. A `.torrent` file added again does the same. What was given last is what is sent, the magnet or the file, whichever the row had before. A magnet copied to the clipboard ([ADR 0017](./0017-a-magnet-taken-from-the-clipboard.md)) does the same.
