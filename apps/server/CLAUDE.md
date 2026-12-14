# Scia — Engine CLAUDE.md (`apps/server`)

Loaded when working under `apps/server/`. **Extends** the root `CLAUDE.md`; wins for the engine.

The engine downloads. It is a plain Node process: Electron forks it as a `utilityProcess`, the tests and `npm run dev` run it under Node. **It never imports `electron`** (ESLint enforces it).

The reasons and the edge cases behind each rule are in [`docs/development/engine.md`](../../docs/development/engine.md). Read the section for a rule before you change the code it governs.

## Rules

- **Ports only where there is a seam.** `RemoteSource`, `LinkResolver`, `StateStore`. Add no port without a second implementation or a test that needs the seam.
- **The part file is the truth about bytes.** The record keeps `covered()`, never `progress()` (#347). A failed sync stops it moving; a crash re-downloads a little and never corrupts. Detail: [engine.md](../../docs/development/engine.md).
- **`state.json` is written once for the changes that come together** (`JsonStateStore.save`, #63). An engine that has stopped starts no write (#359). Detail: [engine.md](../../docs/development/engine.md).
- **A ranged part file is sparse, and its room is checked, not reserved** (ADR 0026, #182). A kept part file is not checked again.
- **A file is never overwritten.** Names are unique against the folder and the downloads on their way, and checked again at the rename (`.scia`, `.scia.pieces`, `.scia.picture`, `.scia.sound` are reserved with the name).
- **A finished file carries its system's mark of network origin** (ADR 0003, `origin-mark.ts`): written before the rename, with the zone and never the address. A refused mark is logged, never a failure.
- **Names from a host are hostile.** They pass through `sanitizeFileName` and lose any path. A test covers every new source of names.
- **Retry what can heal, not what cannot.** A dropped connection, a 5xx or a 429 retries with backoff; a 404 or a 403 fails at once. A 204 to a range is busy; a 200 to a first byte is a range answered wrongly (#65).
- **`Accept-Encoding: identity` always.**
- **One speed limit for everything** (`Throttle`, over `Pacer` of `@scia/core`). A connection reads only against room booked before the read. Four exceptions, each bounded. Detail: [engine.md](../../docs/development/engine.md).
- **`GET /events` is never silent for long** (`EVENTS_KEEP_ALIVE_MS`).
- **`state.json` takes a new setting with a default.** A file that does not parse is set aside as `.unreadable`. Every file renamed into place waits through `renameWhenFree` (#307, #341).
- **A log line never names a file or a command by its path** (`describeFailure`, #357). Detail: [engine.md](../../docs/development/engine.md).
- **The theme is a setting**, and the page is served wearing it (`data-theme` on `<html>`).
- **The download folder has its own route** (`PUT /settings/download-directory`, app's token). Writing is proven by writing, never by asking the system.
- **The key of a service lives in the engine's memory and the vault, and nowhere else** (ADR 0004). Never in `state.json`, a log, an error, an address or an answer. A key is kept only after its service accepted it.
- **The service routes are for the app's token alone** (`/integrations`). A key also arrives by a code the person confirms on the service's site (ADR 0013).
- **A service is spoken to at one address, and its body is what it said.** Read the service's documentation again before changing its client; do not rely on memory for its endpoints or codes.
- **A hoster's link is unlocked at the start of its run, through `LinkResolver`** (ADR 0005). The service is asked once; the link is kept. A direct link that expires is asked again, keeping the bytes (ADR 0022). A web page is never saved over a service's link. **No link is started on a guess.** A file host's link with no service is not fetched as it stands (ADR 0006). Detail: [engine.md](../../docs/development/engine.md).
- **Magnets go through the connected service** (ADR 0014). Magnets of the account are read only while the page shows them (ADR 0016). A magnet copied to the clipboard is sent at once while a service is connected (ADR 0017).
- **A link that opens into several files waits in the list for the person to choose** (ADR 0025).
- **A video page is read by yt-dlp; the engine downloads it** (ADR 0009). yt-dlp is told only what this file says, is stopped with its whole tree, runs in a folder of its own with an environment built from nothing, and its `ERROR:` lines are the only ones read. A stream is fetched as pieces and made into one mp4 inside the engine (ADR 0010). A picture and its sound are joined into one mp4 (ADR 0021). A join refused is not tried again (#241). Detail: [engine.md](../../docs/development/engine.md).
- **A Bunkr album becomes downloads in a folder of its own, read by a reader of Scia's own** (ADR 0024). Bunkr's reader decides before any service. Respect the hosts: no cookie, no solved challenge, a 403 is `ALBUM_REFUSED`. Detail: [engine.md](../../docs/development/engine.md).
- **The links copied to the clipboard are offered, and the engine keeps what it knows** (ADR 0012). A video's title is read at once, within limits (#285, #399).
- **The shipped yt-dlp is brought up to date by the engine** (ADR 0011). A build is used only with a good signature and the sha256 its sums give. The shipped build is never written to. Detail: [engine.md](../../docs/development/engine.md).
- **Every completed download leaves the list in one request**, and a group leaves only whole (#214, #215).
- **The files of one link that opened into several are one group** (#214, #437). Each paste is its own group. A group's files stand where its link was added.
- **A list of rows is acted on in one request**, with no upper bound on `ids` (#411). Each listed row that can take the action takes it, once, in the engine's order, as one change.
- **No removal deletes a finished file** (#214). Removal takes rows off the list; only unfinished bytes go.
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
