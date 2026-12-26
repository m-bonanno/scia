# ADR 0033 — `.torrent` files opened from the system

- **Status**: accepted
- **Date**: 2026-12-26

## Context

A `.torrent` file dropped on Scia's window, or chosen on its AllDebrid page, goes to the connected service ([ADR 0014](./0014-magnets-through-a-service.md), its amendment). The owner wants it opened by a double click on the file too: "Anche con doppio clic sul file" (26 December 2026, #591). And, asked who may then own these files: "Scia offerta, mai imposta" — Scia is offered by the system, and never takes the place of a torrent client the person has.

electron-builder's `fileAssociations` does take that place. On Windows it writes the value of `Software\Classes\.torrent`, which says whose the files are. On Linux it puts the type in Scia's own desktop entry, and a desktop where the person chose no program takes the first that names the type, by the name of its entry's file: `scia.desktop` would come before `transmission-gtk.desktop`.

Until now the page never gave Scia a file, and main read none of the person's: the bridge names a download by its id, never a path (`apps/desktop/CLAUDE.md`).

## Decision

1. **Windows: a type of Scia's own, named among the programs of `.torrent`.** The installer (`build/installer.nsh`) writes `Software\Classes\Scia.torrent`, with the command that opens a file, and its name in `Software\Classes\.torrent\OpenWithProgids`: what "Open with" reads. The value of `.torrent` itself is never written. The uninstaller, which an update runs too before it installs, removes both and nothing else.
2. **Linux: the `.deb` installs an entry of its own for these files**, `zz-scia-torrent.desktop`: out of the menu (`NoDisplay`), the one that names `application/x-bittorrent`, and last by its name, so that any other program's comes before it. `scia.desktop` names no type. **The AppImage offers nothing**: it installs nothing, and a desktop that takes it in would read the type from its one entry, `scia.desktop`. `Scia.AppImage file.torrent` opens the file.
3. **Main takes the paths the system starts Scia with, and no other** (`engine/opened-torrents.ts`): the arguments that end in `.torrent`, of its own start and of a second one, which ends at once and leaves its files to the Scia that runs. They are read against the folder that start was made from. An address of anything but a file of the disk is not one.
4. **The page asks for the bytes, never for a path.** `takeOpenedTorrent()` takes no argument and answers the bytes of the next file, or nothing; `onTorrentsOpened` says that some arrived. The page sends them to the engine as it does those of a dropped file, and says the same of one that is not a torrent or is too large: main judges nothing but the size it reads. A path is in no answer and no line of the log, which counts the files.
5. **A file opened while Scia quits is not lost**: Scia starts again with it. An update waiting for that quit waits for the next one, as its installer would end the Scia just started.

## Alternatives considered

- **`fileAssociations`.** Rejected by the owner's answer: it makes Scia the program of these files.
- **A switch in Settings that makes Scia their program.** The system has that choice, on every file, for every program.
- **The path given to the engine**, which would read the file. The engine takes no path from outside (`apps/server/CLAUDE.md`), and the road of a dropped file was there.

## Consequences

- On a system with no other program for these files, a double click opens Scia: Windows asks first or takes the one program it knows, a Linux desktop takes it. That is what the owner asked for.
- With no service connected the file is a row that waits, and says to connect one, as a dropped file is.
- The files wait in memory until the page takes them: a session that ends before that loses them, and they are opened again by hand.
- The words of "Open with" are the system's, and so is where it lists Scia.
- Held by specs (`engine/opened-torrents.test.ts`, `.int.test.ts`; the page's), by the E2E suite on the built app (`e2e/opened-torrents.e2e.test.ts`) and by both packages' smoke tests: another program these files belong to keeps them after the install, the repair and the removal. "Open with" itself is for a person, on each system.
