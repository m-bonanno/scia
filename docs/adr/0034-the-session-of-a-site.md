# ADR 0034 — The session of a site is handed over by the extension, sealed for Scia alone, and used only when the site asks for it

- **Status**: accepted; points 1 and 2 are built (#667), Scia's side of 3 to 5 and 7 (#669), the extension's side of 3 to 6 (#671), 8 to 10 (#673), and 12 (#696); the others come with the parts of #210 that follow; point 10 amended below it for a read with no session (#882)
- **Date**: 2026-12-28

## Context

Some pages are shown only to a signed-in person: an Instagram story, a post of an account they follow, a TikTok video. The owner wants Scia to download what their own account sees (#210), and the principle "Respect the hosts" allows what the person's account plays in their own browser, with the session they choose to hand over, site by site. Until now Scia sends and reads no cookie ([ADR 0002](./0002-browser-extension-pairing.md), point 5; [ADR 0009](./0009-the-video-of-a-page.md), point 3).

A session opens the person's account to whoever holds it. It crosses a port of the computer that any program can take while Scia is closed, and the extension sent its pairing code, as it was, to whatever listened there.

The owner's decisions: the session comes from the extension only, never pasted, never a default (19 November 2026); Instagram, TikTok, Facebook and X, never YouTube; kept until the person removes it, its sites listed in Settings (26 December); renewed at each link the extension sends; used only when the site asks for it, a limit of Instagram's for anonymous readers and an age limit the site lifts for the account included; Instagram's stories with a video or a picture from the first version (28 December).

## Decision

1. **The pairing code is never sent.** The person pastes the code as before. Both sides derive from it, with HKDF-SHA-256 and a use of its own for each, what travels between them.
2. **The extension's token is one of these**, and opens what [ADR 0002](./0002-browser-extension-pairing.md) says. The engine refuses the code itself.
3. **A session is sealed for Scia**, with AES-256-GCM under a key derived from the code. The seal covers the site, whether the person pressed or a link renews it, and a number the engine gave out, good once and for a minute. A program that listens in Scia's place, or passes on what it hears, reads nothing.
4. **What Scia says it holds is signed**, over a number the extension chose, with a third derived key. The extension checks it before it reads any cookie, and renews only a site Scia holds that was handed over from this same browser: one browser's account never takes the place of another's without a press.
5. **Forgetting wins.** It voids every number given out, refuses a renewal of a site that is not held, and ends the reads that use the session. Only the person's press brings a site back.
6. **The permission to read cookies, `cookies` in the extension's `optional_permissions`, is asked at that press**: until then the extension has no way to read one. The browser shows no question of its own for it, and it covers every site the extension reaches, which is all of them (seen in Chrome and Brave 159): what tells the person is the popup's own words above the button. The extension reads the cookies of that site's own hosts, and no other's: that is Scia's rule, held by specs, whatever the browser's grant covers.
7. **A session is kept as a service's key is** ([ADR 0004](./0004-the-key-of-a-service.md)): in the engine's memory, and between two runs sealed by the system through main. Where the system protects nothing, it is not kept. It is in no other file that lasts, no log, no error and no answer of the API.
8. **A page is read without it first**, and once more with it only for a refusal a session can mend: a sign-in asked, an age limit the site lifts for a signed-in adult included, a post Instagram keeps from "certain audiences", a private post or account, Instagram's limit for anonymous readers. Never for a busy site, a robot check, DRM, a geographic limit, a post removed or one for paying members. A title read before the download starts never uses it.
9. **yt-dlp is given it in a file of the run's own folder**, readable by the person's account only — on Windows because the account's temporary folder is — and removed first when the run ends; one left by an engine that was killed is removed at the next start. What yt-dlp writes in it is never taken back, and yt-dlp still never reads a browser's store.
10. **The host of the file is sent no cookie**, unless a site of the four is seen to refuse its file without one; then only that site's own hosts.
    - _Amended by #882, 30 December 2026, the owner's:_ this is of a read with a session, after which the host is still sent no cookie, neither the session's nor a visitor's: what yt-dlp names then holds both. After a read with none it is sent the visitor's cookies ([ADR 0009](./0009-the-video-of-a-page.md), point 5).
11. **Nothing is solved or answered in the person's place**: a challenge, a sign-in form, a verification of age the site asks for even of the signed-in account. Scia stops there and says so.
12. **Instagram's stories are read by a reader of Scia's own**, since yt-dlp's drops those with a picture (`InstagramStories`). It asks the story's own page once, with the session, and reads what the page holds of its stories. An address that names one story is that story; one that names only the person is all of theirs, as a post of several items. The engine's first look at any link, which carries no cookie, comes before it, as for every page. No redirect is followed with the session, and a story that ended is said not to be there.

## Alternatives considered

- **yt-dlp reading the browser's store.** Rejected: it reads every site's cookies, breaks with each browser's own protection, and asks nobody.
- **A session pasted by hand.** Rejected by the owner: a cookie file is a secret people end up sharing.
- **The code sent as it is, and a proof asked of the listener.** Rejected: whoever took the port once knows the code, and passes any proof made with it.
- **TLS on the loopback port.** Rejected: a certificate the browser trusts has to be installed on the system, for what a sealed message does alone.
- **Always reading with the session.** Rejected by the owner: a site can limit an account that a program reads with.

## Consequences

- A program that runs as the person can still read the code in Scia's profile, as it can a browser's own store. What is protected is the port.
- The token made from the code is the same at every request. Whoever listened once in Scia's place can add downloads, and since #769 magnets, to Scia with it, until the extension is paired again, as with the code before. It reads no session, brings none back and cannot find the code: that is what the other derived keys are for.
- An extension paired before keeps its code: only what is sent changed. An older extension is refused; none was published.
- A reader does not always tell a page that is gone, or that holds no video, from one that asks for a sign-in: yt-dlp's reader of Facebook says the same of a public post of text alone, Instagram's of an answer that came empty (read in their source, #673). Such a page is read once with the session too.
- A site may limit or block an account read by a program. The popup says it before the first hand-over.
- The extension's token learns which of the four sites Scia holds: more than ADR 0002 gave it, and nothing else.
- When Instagram changes its page, its stories stop until Scia's reader is mended; its posts and reels go on through yt-dlp.
