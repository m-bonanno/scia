# ADR 0038 — A file shared on Google Drive is fetched from the address Google gives it

- **Status**: accepted
- **Date**: 2026-12-28

## Context

The link a person copies from Google Drive (`https://drive.google.com/file/d/<id>/view`) is a page that shows a file. Scia handed the page to yt-dlp, which looks for a video, and the download of a `.zip` failed `PAGE_UNREADABLE` (#691).

Google gives the file itself at `https://drive.usercontent.google.com/download?id=<id>&export=download`. Asked on 28 December 2026 for one byte of a public file, with `confirm=t`, it answered a 206 with the file's name (`Content-Disposition`), its size and `Last-Modified`; for a file it does not show, a 302 to `accounts.google.com`; for an id that is no file's, a 404.

## Decision

1. **A link of a file of Drive is turned into that address, with no page read** (`driveAddressOf`, `apps/server/src/google-drive.ts`): `/file/d/<id>`, `/open?id=` and `/uc?id=` of `drive.google.com`, with or without `/u/<n>/` or a company's `/a/<domain>`, `docs.google.com/uc?id=`, and the address itself. The `resourcekey` an old file is shared with goes with it. The address is made at every run and kept nowhere. The file is then fetched as any other: its own name, several connections, resumed.
2. **`confirm=t` is always sent**: it is the click on "Download anyway", which Google asks when a file is too large for it to scan for viruses. Anyone can make that click; it is a disclaimer, not an access control ("Respect the hosts").
3. **No Google account.** A file that is not shared fails `PAGE_SIGN_IN`. The session of a Google account opens mail and everything else of the person's, so Scia does not ask for it.
4. **A web page is never saved as the file.** Google's sign-in is `PAGE_SIGN_IN`; any other page, such as the one for a file too many people downloaded, is `PAGE_SITE_BUSY`. A shared file whose own name ends in `.html` is taken, when Google answers it from the file's address.
5. **No service is asked, and neither is yt-dlp.** A video shared on Drive is the file its owner uploaded, not a version made for the player. A download an earlier Scia began as a page's video, or through a service, finishes that way.

## Consequences

- One host more that Scia reaches, with the file's id, and its `resourcekey` when the link has one: not the page the link was found on, no cookie.
- When Google changes the address, Scia is updated.
- Not here: a folder of Drive; Google's documents, sheets and slides, which are no files and have to be exported.
