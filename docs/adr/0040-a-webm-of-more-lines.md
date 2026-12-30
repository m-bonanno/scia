# ADR 0040 — A webm is taken for more lines of picture, its picture and sound joined inside Scia

- **Status**: accepted; point 4 amended by [ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md) (#806): the fall back is in the same run
- **Date**: 2026-12-28

## Context

Some sites offer their most lines only in webm: a VP9 or AV1 picture and an Opus sound, apart. [ADR 0021](./0021-picture-and-sound-joined-into-one-mp4.md) joins only an mp4 picture and an AAC sound, so Scia took fewer lines than the page plays (#239). An mp4 opens in every player; a webm does not open in all of them.

Asked which one Scia takes, the owner answered "Webm solo se ha più qualità" (28 December 2026).

## Decision

1. **An mp4 stays the first choice, and a webm is taken only for more lines** (`chooseMedia`), whether it is one file or a pair. At as many lines, or where the site does not name the lines of either, the mp4 is taken. Any other container still comes after an mp4.
2. **A webm pair is a VP9 or AV1 picture and an Opus or Vorbis sound**, each in a webm of its own. At as many lines VP9's first profile comes first: the second is for screens of more colours and looks washed out on the others. A webm picture is never joined to an AAC sound, nor an mp4 one to Opus.
3. **They are joined into one webm, nothing re-encoded**: `WebmReader` and `WebmWriter` in `@scia/core` read and write the elements of EBML (RFC 8794) and Matroska (RFC 9559), and `joinIntoWebm` in the engine reads the two files in turn, a mebibyte at a time.
   - Each frame is copied as it stands, but for its track's number and its time in its cluster. The picture is track 1 and the sound track 2, their own descriptions kept.
   - The frames of both go in the order they play. A cluster starts at each picture a player can start from, or after 30 seconds or 32 MiB; the cues at the end name those pictures, so that a player can jump.
   - The size, the duration and the place of the cues are written over the head once they are known.
   - What Scia does not join is refused, never guessed: more than one track in a file, a protected or packed track, another codec, a time not counted in milliseconds, one element past 16 MiB. A file cut short is unreadable.
4. **A join refused in one container leaves the other's.** `webmJoinRefused` in `state.json` stands beside `joinRefused`, which is the mp4's: after a webm refused, the retry may take the mp4 pair of the same page, where one mark for both would have left it a one file of far fewer lines.

## Alternatives considered

- **The picture of a webm in an mp4**, with its Opus sound: one container for all, but fewer players open an mp4 of VP9 and Opus than open a webm.
- **A shipped ffmpeg**, or a library: refused for the mp4 for reasons that hold here (ADR 0021).

## Consequences

- A page whose best is a webm gives a `.webm`. Its lines are the most the page plays; an old player or a television may not open it.
- A pair takes as much room again while it is joined, as an mp4's does.
- DASH, and a picture and a sound in two different containers, are still not taken.
