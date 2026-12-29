# ADR 0033 — `.torrent` files opened from the system

- **Status**: accepted
- **Date**: 2026-12-26; `engine/opened-torrents.ts` is `engine/opened.ts`, and `takeOpenedTorrent()` and `onTorrentsOpened` are `takeOpened()` and `onOpened`, since [ADR 0041](./0041-magnets-opened-from-the-system.md), which adds magnets

## Context

A `.torrent` file dropped on Scia's window, or chosen on its AllDebrid page, goes to the connected service ([ADR 0014](./0014-magnets-through-a-service.md), its amendment). The owner wants it opened by a double click on the file too: "Anche con doppio clic sul file" (26 December 2026, #591). And, asked who may then own these files: "Scia offerta, mai imposta" — Scia is offered by the system, and never takes the place of a torrent client the person has.

electron-builder's `fileAssociations` does take that place. On Windows it writes the value of `Software\Classes\.torrent`, which says whose the files are. On Linux it puts the type in Scia's desktop entry, and there a program that names a type is one a desktop may take by itself: where the person chose none, it takes the first, and each has an order of its own. GLib goes by folder, then by the name of the entry's file: a Scia in `/usr/share` comes before a client installed as a snap, whatever its name (tried in folders of a trial). COSMIC Files goes by the name shown (read in its source, `mime_app.rs`): Scia comes before Transmission. No name of a file puts Scia last everywhere.

Until now the page never gave Scia a file, and main read none of the person's: the bridge names a download by its id, never a path (`apps/desktop/CLAUDE.md`).

## Decision

1. **Windows: a type of Scia's own, named among the programs of `.torrent`.** The installer (`build/installer.nsh`) writes `Software\Classes\Scia.torrent`, with the command that opens a file, and its name in `Software\Classes\.torrent\OpenWithProgids`: what "Open with" reads. The value of `.torrent` itself is never written. The uninstaller removes both and nothing else — but for the one an update runs before it installs, which leaves them: an update that then fails leaves Scia installed, and the choice of who chose it whole.
2. **Linux: Scia's entry does not name the type.** Scia is then among all the programs the desktop lists in "Open with", and opens the file it is given; the desktop's own choice of a program for these files makes it theirs, as it does any program. Never being taken unasked weighed more than standing among the first: the owner's answer allows no exception. The entry names one type, `application/x-scia`, which no file has: COSMIC lists for a file only the programs that name some type. The AppImage, which installs nothing, opens a file it is given, `Scia.AppImage file.torrent`; its entry, for who adds it to a desktop, is the same.
3. **Main takes the paths the system starts Scia with, and no other** (`engine/opened-torrents.ts`): the arguments that end in `.torrent`, of its own start and of a second one, which ends at once and leaves its files to the Scia that runs. They are read against the folder that start was made from. An address of anything but a file of the disk is not one.
4. **The page asks for the bytes, never for a path**, and only while it reaches the engine: main gives each file once, and keeps the others. `takeOpenedTorrent()` takes no argument and answers the bytes of the next file, or nothing; `onTorrentsOpened` says that some arrived. The page sends them to the engine as it does those of a dropped file, and says the same of one that is not a torrent or is too large: main judges nothing but the size it reads. A path is in no answer and no line of the log, which counts the files.
5. **A file opened while Scia quits is not lost**: Scia starts again with it. An update waiting for that quit waits for the next one, as its installer would end the Scia just started.

## Alternatives considered

- **`fileAssociations`.** Rejected by the owner's answer: it makes Scia the program of these files.
- **On Linux, a second entry that names the type, last by the name of its file.** Written first, and taken out: it still took the files from a snap's client on GLib, and from Transmission on COSMIC.
- **A switch in Settings that makes Scia their program.** The system has that choice, on every file, for every program.
- **The path given to the engine**, which would read the file. The engine takes no path from outside (`apps/server/CLAUDE.md`), and the road of a dropped file was there.

## Consequences

- On Linux a double click opens Scia only once the person made it the program of these files: by "Always use" in the "Open with" of GNOME and KDE. COSMIC has no such choice for a program that does not name the type; there it is `xdg-mime default scia.desktop application/x-bittorrent`, once, and "Open with" lists Scia without it.
- On a Windows with no other program for these files, Windows asks which to use, or takes the one it knows, Scia: not seen.
  - _Seen on 26 December 2026, on `v1.0.0-beta.111` (#613):_ Windows takes Scia by itself. The files wear Scia's icon, and a double click opens one in Scia.
- With no service connected the file is a row that waits, and says to connect one, as a dropped file is.
- The files wait in memory until the page takes them: a session that ends before that loses them, and they are opened again by hand.
- The words of "Open with" are the system's, and so is where it lists Scia.
- Held by specs (`engine/opened-torrents.test.ts`, `.int.test.ts`; the page's), by the E2E suite on the built app (`e2e/opened-torrents.e2e.test.ts`) and by both packages' smoke tests: on Windows another program these files belong to keeps them after the install, the repair and the removal; on Linux what GLib says of them is the same before the `.deb` and after. "Open with" itself is for a person, on each system.
