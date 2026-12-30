# ADR 0030 — A page's video is asked in the ranges its reader names

- **Status**: accepted
- **Date**: 2026-12-02

## Context

#412's hand run on Linux showed a YouTube video downloading at about 2 MB/s (1.9 MiB/s) on a 16 MB/s (15.3 MiB/s) line. yt-dlp alone got about 23 MiB/s on the same video (#421).

[ADR 0009](./0009-the-video-of-a-page.md) has the engine fetch a page's video "as any other file". The engine plans one segment per connection, and each connection asks its whole segment in one request: on a large video, ranges of tens or hundreds of MiB.

A probe on 2 December 2026 measured the cause on one public video, at two qualities. It used the shipped yt-dlp 2026.11.23, the addresses and headers it gave, and a line of 33.9 MB/s (32.3 MiB/s) that hour.

- **A range longer than a threshold is held, from its first byte, to about twice the video's bitrate.**
  - The threshold lay between 11 and 11.5 MiB at both qualities.
  - One request for 11.5 MiB or more got 0.92 MiB/s on an AV1 1440p file (about 0.47 MiB/s of bitrate) and 2.04 MiB/s on its 2160p file (about 1.07 MiB/s).
  - Ranges of 10 or 11 MiB, asked one after another on one connection, got 40–56 MiB/s.
- **The engine's way** (8 connections, one range each) got 16.7 MiB/s on the 2160p file. 8 connections asking 10 MiB ranges got 78 MiB/s. The engine itself, from `develop` at `affe0f3`, downloaded that video at 17.1 MiB/s.
- **The `Range` header and `&range=` in the address's query were equally fast.** The query form answers `200`, not `206`.

So the speed was set by the video's bitrate and the connection count, not by the line.

yt-dlp already says how long a request may be. Every https format YouTube gives carries `"downloader_options": {"http_chunk_size": 10485760}` in its JSON (`--dump-single-json`). yt-dlp asks in that size itself, and so does YouTube's own player: short ranges, one after another.

The owner decided on 2 December 2026, on #421:

- asking a page's video in pieces of 10 MiB, as YouTube's player and yt-dlp do, with the same connection count, is within "Respect the hosts": "Sì, rientra (Consigliato)";
- the gate's measure becomes "at least the line's speed that hour", in place of "close to yt-dlp's own": "Sì, cambiala (Consigliato)". yt-dlp alone reached only 5.6 MiB/s on average in the hour of the probe.

## Decision

1. **The request size is read from yt-dlp.** The engine reads `downloader_options.http_chunk_size` of each format: the most bytes one request of that format may ask (`requestBytes`).
   - It is checked where it enters, as every value a site gives is: a whole number of bytes of at least 1 MiB (`LEAST_REQUEST_BYTES`, `requestBytesOf` in `media-choice.ts`).
   - Anything else is no size, and never a reason to refuse the format.
2. **It is kept with the source.** The chosen file keeps its own size; for a pair ([ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md)), the picture and the sound each keep their own; a stream keeps none, since its pieces are requests of their own already.
   - It is kept in `state.json`, in `video.source.requestBytes` and in its `sound`, so a pause and a restart keep it.
   - A state written before, or a value that is no size, loads as no size, and the video is kept.
3. **A segment is asked in ranges no longer than the size**, one after another on its connection (`DownloadTask`, `requestBytes`).
   - Requests use the `Range` header and expect the `206` the engine expects of every range. The site's address is not changed.
   - The connections are the ones Settings gives, and splitting a segment for an idle connection keeps its rule.
   - The speed limit is booked per request, from before the host is asked to its last read, and nothing is booked after that read. The read after it is made only to find the request's end, which keeps the connection for the next request; a host that sends past the end it was asked has that one read kept, paid for at the request's end, and nothing more read: the fourth exception to the speed limit's rule in `apps/server/CLAUDE.md`, the owner's decision on the review of #445.
   - A request that came whole is no failure: the count of failures in a row starts again after it. A request cut short is asked again from where its bytes stopped, as before.
4. **Every other download is asked as before**: a pasted link, a service's link, a Bunkr file, a host without ranges or without a size. One request per segment, or one from the first byte.
5. **"Respect the hosts"**: these are the requests the site's own player makes, in the size the site's reader names (the owner, above). Nothing is solved or hidden, no header is invented, and the connection count stays within Settings.

## Alternatives considered

- **One request size for every host**: no host but googlevideo was seen to need it, and nothing says which size another would want. Every large file from any host would cost more requests for nothing.
- **The range in the address's query (`&range=`)**, as yt-dlp does for YouTube: no faster in the probe. It answers `200`, which the engine reads as a host that stopped serving ranges, and it changes the address the site gave.
- **More connections**: outside the limits in Settings, and each connection is still held to twice the bitrate.

## Consequences

- A YouTube video downloads at the line's speed. Measured on 2 December 2026, on Linux, with the engine run by Node on the same 2160p video (689 MiB, picture and sound): 55.1, 61.3 and 68.2 MiB/s from the first byte, on a line of 49.7–58.0 MiB/s that hour (Cloudflare's 50 MB file), against 17.1 MiB/s for the engine before, timed again in the same hour.
- Requests to googlevideo go from one per segment to about one per 10 MiB, on kept-alive connections.
- A download already running when Scia is updated keeps a source with no size, and stays as slow as before until its page is read again: after a failure, or as a new download. A googlevideo address expires within hours in any case.
- What was checked:
  - **The specs**, against local hosts: what the engine asks (`download-task.int.test.ts`, `page.int.test.ts`, `pair.int.test.ts`), the reading of yt-dlp's JSON (`yt-dlp.int.test.ts`), the choice (`media-choice.test.ts`) and the state (`state-store.int.test.ts`).
  - **One run on YouTube**, on Linux, of the engine under Node, outside Electron's `utilityProcess`. ffprobe read the joined file (AV1 3840×2160 and AAC, 634.6 s each). ffmpeg decoded its sound track with no error; the picture was not decoded.
- What was not checked:
  - **Windows.** The engine is the same there.
  - **The packaged app.**
  - **Sites other than YouTube** whose formats name a size. None was tried.

## Amendment — the connections grow from one (2026-12-30, #870)

Points 3 and 5 speak of "the connections Settings gives", all opened at once. Settings now gives the most a download may open: the picture and the sound each begin with one connection, and have others only while they make the download faster ([`engine.md`](../development/engine.md), "A download begins with one connection"). When a connection comes to the start of a range cut from its own, and the connection that range was cut for has received nothing yet, it takes the range back and asks for it itself, in ranges of the same size. The size of a request, and the rest of the decision, stand.
