# ADR 0010 — A page's video offered as an HLS stream is made into an mp4 inside Scia

- **Status**: accepted; a stream whose sound is in a playlist of its own, amended below, "Amendment — a stream whose sound is apart" (#877); point 4's "no cookie" amended below it for a visitor's cookies (#882)
- **Date**: 2026-11-20

## Context

[ADR 0009](./0009-the-video-of-a-page.md) downloads the video a page plays when the site offers it as one file. Many sites offer their videos only as an HLS stream instead, or offer a stream in better quality than any file: a playlist that lists the pieces of the video (an `.m3u8` file), each a few seconds long, fetched one by one. Piece 2 of #89 (#98) downloads those as well, and the person gets one mp4.

#89 had decided that a shipped ffmpeg would join the pieces. Before anything was built, the owner looked at what that weighs (20 November 2026, on #98). `ffmpeg.exe` in BtbN's LGPL build is 128 MB on disk, and about 53 MB more in the installer. Making the mp4 needs no re-encoding: the pieces are put back together as they are, so the quality is the same whichever tool does it.

The owner decided, the same day:

- **no ffmpeg**: the mp4 is made inside Scia, in JavaScript;
- **AES-128 is downloaded when its key is public**: Scia does what the page's player does for anyone. DRM stays excluded;
- **live streams are recorded until the person stops them**, in a piece of their own (#121).

And on the review of #122 ([their answers](https://github.com/m-bonanno/scia/issues/98#issuecomment-7050627893)):

- the library is mux.js, under the Apache License 2.0 — not the "MIT/BSD" first named to them — with four small dependencies bundled with it; accepted;
- the row measures a stream by its pieces;
- the check on a real site is theirs, on the beta that comes out after the merge;
- a stream that changes partway is refused for now (#123).

## Decision

1. **A stream is a format like a file.** `chooseMedia` takes a format with `m3u8`/`m3u8_native` as its protocol, picture and sound, and no DRM.
   - Its container is `mp4`, the one Scia makes.
   - Between an mp4 file and a stream, the most lines of picture win. At equal lines the file wins, because it is fetched as it stands.
   - DASH (`http_dash_segments`) is not taken, and neither are picture and sound offered apart (#99).
     - _Amended by #99, 23 November 2026:_ picture and sound offered apart are taken, as two files joined into one mp4 ([ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md)). At equal lines a pair comes before a stream. DASH is still not taken.
2. **The engine reads the playlist** (`parsePlaylist` in `@scia/core`, RFC 8216): the pieces, how long each lasts, their number, their key, their init segment and their byte ranges.
   - The address yt-dlp gives is the playlist of one quality. A playlist of qualities instead is `PAGE_UNREADABLE`.
   - A playlist with no end (`#EXT-X-ENDLIST`) is live: `PAGE_LIVE` until #121.
   - A stream that changes partway — a discontinuity, or an init segment that is not the first piece's — fails with `PAGE_FORMAT_UNSUPPORTED` before a piece is fetched (the owner; #123): made into one mp4 it would be a broken file.
   - So does an init segment named under a key, which the key encrypts too (RFC 8216, 4.3.2.4) and Scia does not open yet (#123). An init segment named before the key is clear, and its encrypted pieces are downloaded.
   - A piece's length is from nothing to a day; any other is no playlist.
3. **The pieces are fetched as files are** (`HlsTask`):
   - over the connections the settings allow, each read booked against the one speed limit (`Throttle`), a failure that heals asked again;
   - written one file per piece into a folder beside the part file (`<name>.scia.pieces`), each written under another name, synced to the disk, and renamed once whole; a piece of more than 256 MB is refused;
   - a piece that fails for good ends every connection, and the task waits for them all before it says so; a wait to ask again ends with a pause;
   - after a pause or a restart, what is in the folder is not asked for again;
   - a label in the folder says which quality the pieces are of. Pieces of another quality, found after the page was read again, are thrown away.
4. **AES-128 with a key the playlist names is opened.**
   - The key is fetched from that address, with the headers the site gave and no cookie, once per key. The IV is the key's own, or the piece's number.
     - _Amended by #882, 30 December 2026, the owner's:_ the key is asked for with the visitor's cookies meant for its address, as the playlist and the pieces are ([ADR 0009](./0009-the-video-of-a-page.md), point 5).
   - `SAMPLE-AES`, and a `KEYFORMAT` other than `identity`, are DRM: `PAGE_DRM`, as a session key that names them is.
5. **The mp4 is made in the part file, nothing re-encoded.**
   - Fragmented mp4 pieces are put behind their init segment as they are.
   - MPEG-TS pieces are transmuxed by mux.js (Apache 2.0, bundled in the engine), one piece at a time. The init segment is written once, the timestamps start at zero, and each piece gives a fragment of picture and one of sound.
   - The part file is synced, the folder of pieces removed, and the part file marked and renamed as any download is (ADR 0003). The download's size is the mp4's own, read from the file.
6. **The row says how far it is by the pieces.** A stream's size is not known before, but its length is.
   - The contract carries a `timeline` (milliseconds, each piece a segment of it). It is kept in `state.json` for the row of a stream that is not running.
   - The bar draws the pieces on that line: the segment bar stays Scia's signature.
   - The percentage is the time fetched. The time left assumes that the rest weighs as much per second of video as what was fetched.
7. **A stream fails as a file does.**
   - A host that refuses a piece gives `HTTP_STATUS`, and the row says the address the site gave stopped working: trying again reads the page for a new one (ADR 0009, point 6).
   - The stream's own refusals are page failures with their own sentences.

## Alternatives considered

- **A shipped ffmpeg** (#89's first decision): robust on any format, but 128 MB more on disk, about 53 MB more in the installer, and a third program to fix, update and supervise. Not chosen by the owner, once its size was seen.
- **Keeping the `.ts`**: concatenated MPEG-TS pieces play in many players without any muxing, but the owner asked for an mp4, and not every player opens a `.ts`.
- **yt-dlp downloads the stream**: the download would be outside the engine (ADR 0009, "Alternatives").

## Consequences

- No new program is shipped. The engine grows by mux.js's code, bundled. Its licence travels in the installer (`resources/third-party/mux.js/`).
- The pieces of a stream take as much room again while it downloads: the mp4 is written beside them, and they are removed after.
- A stream's percentage counts time, not bytes. Pieces of unequal weight make the time left an estimate.
- What mux.js does not transmux fails as unreadable. Its output was checked with ffprobe and decoded by ffmpeg, on this repository's fixtures, by hand: 30 frames of picture, all the sound, timestamps from zero. Neither tool is shipped or used by a spec. The fixtures under `apps/server/src/testing/hls/` were made with ffmpeg by `generate.mjs`.
- No site's stream has been seen in the real app. That check is the owner's, on the beta that comes out after the merge ([the owner, 20 November 2026](https://github.com/m-bonanno/scia/issues/98#issuecomment-7050627893)).

## Amendment — a stream whose sound is apart (2026-12-30, #877)

Point 1 left out a stream whose picture and sound are in a playlist each, as SVT Play gives them: the page failed with `PAGE_FORMAT_UNSUPPORTED`, or gave a file of fewer lines. Each part of the answer was already here — the pieces of a playlist, and the join of [ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md).

1. **It is taken as one more format**, of the picture's lines, an H.264 or AV1 picture and an AAC sound as for two files. At as many lines it comes last, after a stream with both: it asks for the most work. A playlist of sound rarely says its codec, so one that does not is taken too, and its init segment is read for it. Of several sounds it is the last its reader lists, which orders them from worst to best, among those of the picture's own manifest where there is one.
2. **Only pieces of fragmented mp4 are joined.** mux.js starts each MPEG-TS stream's timestamps at zero, so a picture and a sound transmuxed apart could lose their step. The two init segments are read before a piece is asked, and what the join would refuse of them — a codec, a second track, no fragments — is refused then, with nothing downloaded.
3. **The pieces of both are asked in the order of time**, over the same connections, each playlist's with its own signature and headers. The sound's wait in the picture's folder, under `sound`: whatever removes the one removes both, and no other name is reserved beside the file. They are labelled by what the reader calls that sound (`format_id`), the same at every read, never by an address, which changes as its site signs it. The line of time the row draws is the picture's, and a piece of it is counted once the sound that plays with it is there.
4. **The mp4 is joined straight from the pieces**, with no file made of either first, which would take their room once more. The plan and the copy are ADR 0021's.
5. **What the two hold and Scia does not join is `PAGE_NOT_JOINED`**, a playlist that changes partway included: the same run goes on to the page's next version, as ADR 0021's amendments say. The refusal has a mark of its own, `streamJoinRefused`, so that a page that also offers two files still gives them.
6. **What only a playlist says never costs a byte kept.** One that is protected, live, a notice or no playlist, at an address the page has just given and with no piece kept, gives way to the page's next version — which the page gave before this — and is refused as in point 5, so that no later run comes back to it over the bytes of that version. With no other version, or with pieces kept, the download fails with that cause, keeps them, and a retry tries it again. At an address kept from an earlier run, it may be the address that expired: the page is read again first, once, but for an item of a post, which its retry reads again. A host that refuses an address fails as it does for any stream (point 7).

Seen on a public video of SVT Play, on Windows, by the engine run under Node: 18 minutes in 1080p, 445 MB in 22 s, played in Chromium with its sound, from its start, its middle and its end.
