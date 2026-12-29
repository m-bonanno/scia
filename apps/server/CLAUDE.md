# Scia — Engine CLAUDE.md (`apps/server`)

Loaded when working under `apps/server/`. **Extends** the root `CLAUDE.md`; wins for the engine.

The engine downloads. It is a plain Node process: Electron forks it as a `utilityProcess`, the tests and `npm run dev` run it under Node. **It never imports `electron`** (ESLint enforces it).

The reasons and the edge cases behind these rules are in [`docs/development/engine.md`](../../docs/development/engine.md), in the same order. Read the matching part there before you change the code a rule governs.

## Rules

- **Ports only where there is a seam.** `RemoteSource`, `LinkResolver`, `StateStore`. Add no port without a second implementation or a test that needs the seam.
- **The part file is the truth about bytes.** The record keeps `covered()`, never `progress()` (#347). A failed sync stops it moving; a crash re-downloads a little and never corrupts.
- **`state.json` is written once for the changes that come together** (`JsonStateStore.save`, #63). An engine that has stopped starts no write (#359); a removal asked once the last save has begun is refused (`409`).
- **A ranged part file is sparse, and its room is checked, not reserved** (ADR 0026, #182). On Windows the sparse marker runs through `RunProgram`, with an environment of `{ SystemRoot }` and nothing else, ended at `SPARSE_LIMIT_MS`. A kept part file is not checked again.
- **The engine's disk threads are `ENGINE_THREADPOOL_SIZE`** (`UV_THREADPOOL_SIZE`, from `@scia/contracts`), one per write its downloads can have at once, and four spare.
- **A file is never overwritten.** Names are unique against the folder and the downloads on their way, and checked again at the rename. `.scia`, `.scia.pieces`, `.scia.picture`, `.scia.sound` are reserved with the name.
- **A finished file carries its system's mark of network origin** (ADR 0003, `origin-mark.ts`): written before the rename, with the zone and never the address. A refused mark is logged and kept with the download (`unmarked`), for its row to say (#34), never a failure.
- **Names from a host are hostile.** They pass through `sanitizeFileName` and lose any path. A test covers every new source of names.
- **Retry what can heal, not what cannot.** A dropped connection, a 5xx or a 429 retries with backoff; a 404 or a 403 fails at once, but for a page's video: refused with a 403 or a 410, its page is read again once in the run (ADR 0009, #577). A 204 to a range is busy; a 200 to a first byte is a range answered wrongly (#65); a 206 that does not say it starts where it was asked is refused and asked again (#573). A host busy past every attempt (429, 503) is given fewer connections, then one download at a time (#579). A busy host's `Retry-After` is waited for from its second refusal, up to a minute (`retryWaitMs`, #656). **What does not answer at all — a host, the line, a service under maintenance — is waited for until it does**, one wait for all its downloads, outside the queue's places, then one of them tried in its turn (`waits.ts`; the owner, #724, #726); a refusal, and a certificate that is not valid, still fail.
- **`Accept-Encoding: identity` always.**
- **One speed limit for everything** (`Throttle`, over `Pacer` of `@scia/core`). A connection reads only against room booked before the read. Its clock is `performance.now`, never the system's. Booking unread room is settled when a download ends. A limit change wakes whoever waits. `HttpSource` times a host's silence only while a read waits. Four exceptions, each bounded (#421).
- **`GET /events` is never silent for long** (`EVENTS_KEEP_ALIVE_MS`): a comment with nothing to send.
- **`state.json` takes a new setting with a default, and a failure's code of a later Scia as none** (#642). A file that does not parse is set aside as `.unreadable`. Every file renamed into place waits through `renameWhenFree` (#307, #341).
- **A log line never names a file or a command by its path** (`describeFailure`, #357). It says the `code`, the call's name, and for a program `killed`, `signal` and the exit `code`. Never a message that names a path or an account. An error nobody caught ends the engine with a line of that kind (`crashedLine`, #361), in place of Node's own, which names files.
- **A key, an unlocked link, a magnet and a video's address are never in an answer of the API and never in a log**; a spec reads both (ADR 0004, ADR 0005, ADR 0009, ADR 0014). The unlocked link lives in `state.json`, as its own rule says.
- **The theme and the font are settings**, and the page is served wearing them (`data-theme` and `data-font` on `<html>`).
- **The download folder has its own route** (`PUT /settings/download-directory`, app's token). It takes the absolute path the system's dialog gave, never a path from the page. Writing is proven by writing, never by asking the system.
- **The key of a service lives in the engine's memory and the vault, and nowhere else** (ADR 0004, ADR 0023). A key is kept only after its service accepted it; a kept key not read back at a start is said (`keyNotRead`).
- **A key also arrives by a code the person confirms on the service's site** (ADR 0013). The check token stays in the engine's memory. A code's page is taken only on the service's own site (`isServiceSite`).
- **The service routes are for the app's token alone** (`/integrations`). Connecting and disconnecting happen one at a time, and a write that was given up on is undone.
- **A service is spoken to at one address, and its body is what it said.** Redirects are not followed. Whether a request succeeded is read in the body. Read the service's documentation again before changing its client; do not rely on memory for its endpoints or codes.
- **A hoster's link is unlocked at the start of its run, through `LinkResolver`** (ADR 0005). The service is asked once; the link it gave is kept. A direct link that expires is asked again, keeping the bytes (ADR 0022). A web page is never saved over a service's link.
- **No link is started on a guess.** A link a service owns is never fetched as it stands. A file host's link with no service connected is not fetched (ADR 0006), and the public list of hosts is read at most every six hours.
- **Magnets and `.torrent` files go through the connected service** (ADR 0014). A file's bytes are kept beside the state until its row leaves; its name and its hash are in no log. Magnets of the account are read only while the page shows them (ADR 0016). A magnet copied to the clipboard is sent at once while a service is connected (ADR 0017).
- **A link that opens into several files waits in the list for the person to choose** (ADR 0025). A protector's or shortener's link the service gives nothing for is fetched as it stands.
- **A video page is read by yt-dlp; the engine downloads it** (ADR 0009). yt-dlp is told only what `yt-dlp.int.test.ts` lists: the known readers only, no restriction worked around, no cookie but the session of a second read (ADR 0034: only where the site asked for a sign-in, never for a title), no configuration, one video. Its folder is made by `mkdtemp`, its environment is built from nothing, and it is stopped with its whole tree. At a start, a profile's old folders are removed only when `lstat` shows them to be folders of this account: a link, or another account's folder, is left and logged (CVE-2022-21658). Only its `ERROR:` lines are read. A new wording becomes a case of `testing/fake-yt-dlp.mjs`, quoted from a real run (#450).
- **A stream is fetched as pieces and made into one mp4 inside the engine** (ADR 0010). No ffmpeg. A picture and its sound are joined into one mp4 (ADR 0021), or into one webm where that has more lines (ADR 0040). A join refused is not tried again (#241).
- **Instagram's stories are read by a reader of Scia's own** (ADR 0034, point 12), from the story's page alone and only with the session handed over: no redirect is followed with it, no error says what was asked.
- **A file shared on Google Drive is fetched from the address Google gives it** (ADR 0038): no page read, no service asked, no Google account, and a web page answered in its place is never saved as the file.
- **A Bunkr album becomes downloads in a folder of its own, read by a reader of Scia's own** (ADR 0024). Bunkr's reader decides before any service. Respect the hosts: no cookie, no solved challenge, a 403 is `ALBUM_REFUSED`. What a host writes is read in linear time: no regular expression that backtracks over it.
- **The links copied to the clipboard are offered, and the engine keeps what it knows** (ADR 0012). A video's title is read at once, within limits (#285, #399).
- **The shipped yt-dlp is brought up to date by the engine** (ADR 0011). A build is used only with a good signature and the sha256 its sums give. The shipped build is never written to, and reads the pages when the one taken cannot be started (`setAside`, #126).
- **Every completed download leaves the list in one request**, and a group leaves only whole (#214, #215).
- **The files of one link that opened into several are one group** (#214, #437). Each paste is its own group. A group's files stand where its link was added.
- **A list of rows is acted on in one request**, with no upper bound on `ids` (#411). Each listed row that can take the action takes it, once, in the engine's order, as one change. The queue is held while a pause or a removal is under way (#462). A pause sets every listed one Paused before any running one stops.
- **A queued download starts now, in the place of the one started last** (#492; `startNow`, `startNowMany`, `sendBackFor` and `queueOrder` of `@scia/core`). `POST /downloads/:id/start-now` (`404` unknown, `409` for a state other than Queued) and `POST /downloads/start-now` (`{ ids }`), the app's token only, answer `{ count, sentBack }`. When every place under "Downloads at once" is taken, the newest running downloads that the request does not name are stopped (`StopIntent.SendBack`), keep their bytes, and go back Queued at the head of the queue (in memory only). Start-nows go one at a time inside `#holding`; once the engine is stopping, one is refused `409` "Scia is stopping.".
- **Removal keeps a finished file; only the trash action sends it to the system's trash** (#214; #491, the owner, 8 December 2026). Removal takes rows off the list; only unfinished bytes go. The engine never calls the trash: `POST /downloads/trash` answers which files and folders main may send, and main does it.
- **Two tokens, two scopes** (ADR 0002). The app's token opens every route; the extension's token opens `EXTENSION_ROUTES` and nothing else. A new route is app-only unless the ADR is amended.
- **Only the engine's own host is answered** (`127.0.0.1` or `localhost`), and no CORS header is ever sent.
- **The environment is the configuration** (`config.ts`): `SCIA_*` variables given by main, never a file beside the executable.
- **Errors cross the API as `{ error: { code, message } }`** with a code from `ApiErrorCode`; the text a person reads lives in the renderer.

## Testing

- `*.test.ts` — pure pieces (config), and the throttle on a clock and timers the spec moves.
- `*.int.test.ts` — `DownloadTask`, `HttpSource` and `DownloadManager` against `testing/range-server.ts`, a real HTTP host on a free port, and a temp folder. Compare bytes, not counters.
- `*.feature.test.ts` — the API through `app.request()`: every route's token, scope and status code.
- A service is a local host too: `testing/alldebrid-server.ts`. Every key in a spec is made up.
- Timing in tests comes from `until(condition)`, never from a fixed sleep; retry delays and the idle timeout are injected. A rate is proven against a host that does not pause, counted in bytes.
