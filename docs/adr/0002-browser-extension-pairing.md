# ADR 0002 — The browser extension reaches the app over localhost, with a pairing token

- **Status**: accepted; amended by [ADR 0034](./0034-the-session-of-a-site.md): the pairing code itself is no longer sent; point 5, no cookies, but for the session of a site the person hands over; its permission, `cookies`, is asked at that press; and by [ADR 0035](./0035-the-post-under-the-pointer.md): on four sites a script of the extension finds the post that was right-clicked; since #207 the extension's token also opens `POST /downloads/take`, which adds a download as `POST /downloads` does, and since #756 the extension sends there, too, the name the browser had for the file; and by [ADR 0042](./0042-the-posts-of-linkedin.md): the permission `scripting`; and since #940 the title of a page, with several of its files (point 5); and by [ADR 0044](./0044-the-files-a-page-links-to.md): `scripting` also reads the links of the page in front
- **Date**: 2026-11-19

## Context

The extension must hand links to the desktop app. The app listens on `127.0.0.1`, where every program and every web page on the computer can send requests. A page must not be able to make Scia download a file, read the list of downloads, or change settings.

## Decision

1. **The engine listens on a fixed port, 47821** (`DEFAULT_API_PORT`), so the extension finds it without a search. `--port` overrides it for runs that are not the installed app.
2. **Every route but `/health` needs a bearer token.** Two exist:
   - the **app token**, random at every launch, given to the page by the preload: every route;
   - the **extension token**, random once, kept in the engine's data folder, shown in the app's settings for the person to copy into the extension: `POST /downloads` and `GET /extension/check`, nothing else (`EXTENSION_ROUTES`). _Amended by #747, 29 December 2026:_ also `GET /extension/theme`, which gives the name of the theme chosen in Settings and nothing else of them. _Amended by #723, 29 December 2026:_ and the name of the font. _Amended by #769, 29 December 2026:_ also `POST /magnets`, which adds a magnet as one pasted.
3. **Only the engine's own host name is answered** (`127.0.0.1:<port>`, `localhost:<port>`): a page that points a domain of its own at 127.0.0.1 (DNS rebinding) gets a 403.
4. **No CORS header is ever sent.** A web page cannot read an answer, and a request with an `Authorization` header from a page dies at its preflight. The extension is not subject to CORS for hosts in its `host_permissions`.
5. **The extension sends a link and the page it was on.** No cookies, no session headers. _Amended by #940, 30 December 2026:_ with two files or more of a page sent at once, also the page's title, or its host where it has none, as the name of the folder they go in (`pageFolder`). It is a name and never a path: the engine makes it safe and makes the folder inside the download folder, so the token still writes nowhere else, and `POST /folders` stays closed to it.

## Permissions of the extension

| Permission                  | For                                                                                                                                                                                                                                                                  | Lets it see                                                                                         |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `webRequest` + `<all_urls>` | Noticing the video and audio files a page loads                                                                                                                                                                                                                      | Response headers of every request                                                                   |
| `alarms`                    | Asking Scia every 30 seconds whether it runs, for the icon to say it, with no token (#742)                                                                                                                                                                           | —                                                                                                   |
| `contextMenus`              | "Download with Scia" on a link, a video, an audio, an image                                                                                                                                                                                                          | The link that was clicked                                                                           |
| `downloads`                 | Passing the browser's downloads to Scia, when the person asks                                                                                                                                                                                                        | The browser's download list                                                                         |
| `storage`                   | The pairing token, the port, the per-tab list of media                                                                                                                                                                                                               | —                                                                                                   |
| `scripting`                 | Finding the number of a post of LinkedIn, among its page's own scripts, as the person asks for one ([ADR 0042](./0042-the-posts-of-linkedin.md)); listing the files the page in front links to, as the popup opens ([ADR 0044](./0044-the-files-a-page-links-to.md)) | The numbers of the posts in that page; the links of the page in front, and the pictures inside them |

## Alternatives considered

- **Native messaging.** No open port at all. Rejected for now: a manifest to register per browser and per platform (the registry on Windows), a host executable to ship, and an installer step that can fail silently. Worth revisiting when the extension is published.
- **No token, origin check only.** Rejected: any local program can forge an `Origin` header.
- **One token for everything.** Rejected: the extension's token lives in the browser's storage, a weaker place than the app's memory; it must open as little as possible.

## Consequences

- If another program holds port 47821 the engine does not start, and the app says so. A fallback port with discovery by the extension is on the roadmap.
- Re-pairing is deleting `extension-token` from the engine's data folder: the engine makes a new one at its next start.
- Downloads behind a login fail when sent from the extension, because Scia does not have the session. Forwarding cookies is a separate, explicit, per-site decision of the person, to be designed with its own ADR.
