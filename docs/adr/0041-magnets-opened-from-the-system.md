# ADR 0041 — Magnets opened from the system

- **Status**: accepted
- **Date**: 2026-12-29

## Context

The extension can offer "Download with Scia" only on the picture that stands for a magnet (#769): Chromium's menus tell a magnet written as text from no other link. A click on a magnet is the system's: it starts the program magnets belong to. The owner, asked whether that click should open Scia, answered "Si" (29 December 2026, #777).

[ADR 0033](./0033-torrent-files-opened-from-the-system.md) settled the same for `.torrent` files, "Scia offerta, mai imposta": a torrent client the person has keeps them. There Scia is offered beside the others. A browser has no "Open with" for an address, so a magnet with no program opens nothing: being offered alone would be nothing at all.

What a magnet says is written by a web page, and Windows puts it in a command line as it is.

## Decision

1. **Windows: Scia is among the programs for magnets, and takes them only where no program has them.** The installer writes a type of Scia's own, `Scia.magnet`, and Scia's entry among the programs of "Default apps" (`Software\RegisteredApplications`, its `Capabilities`). It writes `Software\Classes\magnet`, which says whose magnets are, only when no program has them: none the person chose that is still there (`UserChoice`, and Windows 11's `UserChoiceLatest`), none with a command for them, none that "Default apps" lists for them. The last is asked because qBittorrent's installer leaves the first two empty.
2. **It is asked anew at each install and update.** Scia first takes back its own `Software\Classes\magnet`, then looks: a client installed since has them from there on. Scia's is known by its command, the same as its own type's, so no other program's is removed; what a program gone left there with no command, which opens nothing, Scia writes over. The uninstaller removes what Scia wrote — but for the one an update runs, as in ADR 0033.
3. **Linux: Scia's entry does not name the scheme**, for the reason of ADR 0033, point 2: a desktop would take Scia by itself where a client is installed. Scia opens the magnet it is given; the person makes it theirs with `xdg-mime default scia.desktop x-scheme-handler/magnet`.
4. **Nothing in a magnet becomes an option or a file.** Windows' command is `"Scia.exe" -- "%1"`. A quote in a magnet would end its argument, and what follows would be read as switches: of Scia's (`--alldebrid-api`), or of Chromium's, one of which starts a program. Past `--` neither reads any. Electron's own check of its command line is no help here: it refuses a word after an address, never a switch. Tried on Windows with Electron 44.13.3: started with a magnet and `--foo=bar` after it, Chromium has the switch; with `--` before them it has not, and both are words. Scia's own reading stops at `--` and at a magnet too, and after a magnet it takes no path, which could name a file of another computer (`optionsIn`, `openedIn` in `engine/opened.ts`). A start that follows this one is given its options, `--`, the files, then the magnets.
5. **The road is the one of an opened file** (ADR 0033, points 3 to 5): main keeps what was opened until the page asks. `takeOpened()` answers the bytes of a file or the text of a magnet, and `onOpened` says that something arrived. The page sends each magnet by itself to `POST /magnets`, as a pasted one; the engine judges it, and one it does not take is said in a notice. The log counts, and holds no magnet.

## Alternatives considered

- **`app.setAsDefaultProtocolClient`, or electron-builder's `protocols`.** Both make Scia the program of magnets whoever has them, and on Linux put the scheme in its entry.
- **Only listed in "Default apps".** Nothing would open until the person found that page of Windows' settings.
- **A question at the first start, or a switch in Settings.** The system has that choice for every program.

## Consequences

- On a Windows with no torrent client a click on a magnet opens Scia, after the browser's own question. With no service connected the row says to connect one, as a pasted magnet's does.
- A client installed after Scia, for every user of the computer, has magnets only from Scia's next update, unless the person chooses it: Windows reads the person's keys before the computer's.
- A client removed leaves magnets to nobody until Scia's next update.
- **Not seen yet**: a click in a real browser; Windows' own window with several programs; a client from the Microsoft Store.
- Held by specs (`engine/opened.test.ts`, `engine/launch-options.test.ts`; the page's; `build/installer.int.test.ts`, which writes a scheme of its own in the registry), by the E2E suite (`e2e/opened.e2e.test.ts`) and by both packages' smoke tests: on Windows the program Windows itself names for a magnet, and a magnet with a switch after it; on Linux what GLib says of magnets before the `.deb` and after.
