# Scia — Extension CLAUDE.md (`apps/extension`)

Loaded when working under `apps/extension/`. **Extends** the root `CLAUDE.md`.

A Manifest V3 extension for Chromium browsers. It hands the desktop app links and the media a page loaded. The app does the downloading.

- **It observes; it never alters.** `webRequest` listeners read response headers and return nothing. No request is blocked, redirected or rewritten.
- **It sends only to the app on this computer** (`http://127.0.0.1:<port>`), with a token made from the pairing code the person copies into its options ([ADR 0002](../../docs/adr/0002-browser-extension-pairing.md)). The code itself is never sent: whatever listens on Scia's port could read it ([ADR 0034](../../docs/adr/0034-the-session-of-a-site.md)). No other host is contacted but for a picture: the popup shows a video's picture by asking for the video's beginning the host that gave it to the page, as that page did, its cookies included, and for the picture of a post, without them; never from a private window (the owner, #675, #687). Nothing is collected.
- **What it sends is a link and the page it was on**, and the session of a site only as the person chose ([ADR 0034](../../docs/adr/0034-the-session-of-a-site.md); `session.ts`): Instagram, TikTok, Facebook or X, at the press of a button of the popup, then again before each link of a site handed over from this browser that Scia still holds. Never from a private window. No cookie is read before Scia signed its answer, none but that site's, and it leaves sealed. A renewal that fails never stops the link: links are sent by `sendLinks`, never by `sendToScia` alone. `chrome.cookies` is read at each use: the browser adds it once the permission is given.
- **The browser's own download is stopped only after Scia took the link**, and only when the person turned interception on (#207). It is heard in `onDeterminingFilename`, where the browser waits. Scia takes the link only when the host gives it the same file (`inPlaceOf`): the engine asks, never the extension. A closed Scia, or a file behind a login, loses nothing.
- **On Instagram, TikTok, Facebook, X and Reddit it sends the post, not the files its player loads** ([ADR 0035](../../docs/adr/0035-the-post-under-the-pointer.md), [ADR 0037](../../docs/adr/0037-the-posts-of-a-feed.md)). Each site is a class that extends `PostReader` (`sites/`), listed in `posts.ts` and in the manifest. `post-under-pointer.ts` runs in the pages of those five and no other, changes nothing there, and answers only which post was right-clicked and, when the popup opens, which posts the page shows. What it answers is believed only when it is a post's address, or that of stories of Instagram (#698): what a page is of by its own address is `ownOf`'s to say, what a link leads to `postOf`'s.
- **Adaptive streams are left alone** (`capturableMediaKind` in `@scia/core`): the popup offers what Scia can actually download.
- **The service worker forgets**: it is stopped and restarted at the browser's will. State lives in `chrome.storage` (`storage.ts`), never in a module variable that matters.
- **Logic is pure and tested** (`media.ts`, `scia-client.ts`, with an injected `fetch`); `background.ts`, `popup.ts` and `options.ts` are thin wiring over `chrome.*`.
- **A new permission in `static/manifest.json` needs a line in the ADR**: what it is for, and what it lets the extension see.

## Trying it

`npm run build -w @scia/extension`, then in `chrome://extensions` turn on developer mode and "Load unpacked" → `apps/extension/dist`. Settings does not offer the pairing code until the extension is published (the owner, #152): pair it with the file `engine/extension-token` of the profile the app runs on.
