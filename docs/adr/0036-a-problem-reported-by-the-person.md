# ADR 0036 — A problem is reported by the person, on GitHub, with what Scia copied for them

- **Status**: accepted
- **Date**: 2026-12-28

## Context

On 28 December 2026 a video failed for the owner, and its cause was found only by reading `logs/main.log` by hand and asking yt-dlp again: a tester had to find that file alone, and it did not hold the reader's own words. The owner asked for reports that are ready to send, and for the log of the last days (#679). Scia collects nothing, has no server, and its infrastructure costs nothing.

## Decision

1. **"Report a problem", on a failed download's row and in Settings**, copies a report and opens GitHub's form of a bug in the person's browser. **Scia sends nothing by itself**: the form opens with the version, the system and the failure in its address, so GitHub has those once the page opens; the rest is sent only if the person pastes it and sends the form, with an account of their own.
2. **The page names a failed download by id, or nothing.** Main writes the report: the version, the system, that download's failure as the log tells it, the host of its link, and the last 200 lines of the log.
3. **The address of the form holds the head of the report alone**, within 2,000 characters: Electron opens none over 2,081 on Windows. The form's own field says to paste the rest.
4. **One place takes out what is personal** (`problem-report.ts`), of the address and of the copy alike: links, whose host stays, magnets, whole paths, mail and IP addresses, keys and hashes, and which sites' sessions Scia holds. **A name may remain in a site's own words**: the person reads the report before sending it, and the form asks them to.
5. **The log holds the site's own words for a page it refused**, read as anyone and never with a session (ADR 0034): the first `ERROR:` line of yt-dlp, 300 characters at most, without the page's id that begins it nor an address. Of an answer that could not be read, only the kind of the error, for a parser quotes what it reads.
6. **The log is kept for the last 7 days**: the older lines leave when Scia starts, and a report never holds them. The limit of size stays: 1 MB, then one older file.

## Alternatives considered

- **A server that receives reports.** It would cost, and would collect from people who are told that nothing is collected.
- **A mail.** It shows the person's address, and the owner would have to publish one.
- **Two buttons, or a menu: the form, and the copy.** One press does both, and who has no GitHub account has the copy all the same.

## Consequences

- The person's clipboard is replaced by the report: the form's field says that it was copied.
- An engine that never started has no page, so no button: main's own box says what happened.
- A download of a post's items, an album, a magnet and a title read for a copied link have no words of the site's in the log.
- A field renamed in `bug.yml` would be left empty by GitHub, with no error: a spec holds the names.
