# ADR 0029 — Scia updates itself on Linux, the AppImage and the .deb

- **Status**: accepted
- **Date**: 2026-11-30

## Context

[ADR 0007](./0007-automatic-updates.md) made Scia update itself from this repository's releases where a release carries an installer for its system, and left Linux out: "Linux is not updated … When it is on, AppImage is what electron-updater updates." [ADR 0027](./0027-scia-on-linux-its-packages-and-their-sandbox.md) built two Linux packages, `Scia.AppImage` and `Scia-<v>.deb`, and one `latest-linux.yml` that lists both. Asked which of them update themselves, the owner answered on 30 November 2026: "AppImage e .deb" (over the proposal "solo l'AppImage").

electron-updater 6.8.11 has an updater for each, and each does something Scia does not want at its install:

- **`DebUpdater`** (`out/DebUpdater.js:27-62`) asks for the administrator through the first of `gksudo`, `kdesudo`, `pkexec` and `beesu` it finds, and through a plain `sudo` when there is none — which waits for a password on a terminal Scia does not have. After a failed `dpkg -i` it runs `apt-get install -f -y`, which asks the password a second time.
- **`AppImageUpdater`** (`out/AppImageUpdater.js:71-111`) deletes the running file before it knows the new one can take its place, and starts the new file at once — while the old Scia still holds the single-instance lock — or, at a plain quit, runs it once with `APPIMAGE_EXIT_AFTER_INSTALL`.
- **Its own choice of updater** (`out/main.js:51-62`) reads `resources/package-type` for the `.deb` and otherwise takes any Linux run for an AppImage, by an `APPIMAGE` that a process started under an AppImage inherits.

## Decision

1. **Linux is one of the systems that update themselves** (`SELF_UPDATING_PLATFORMS` in `@scia/contracts/bridge`): the same checks, betas switch, idle download, quit path and restart as on Windows ([ADR 0007](./0007-automatic-updates.md), [ADR 0015](./0015-a-restart-to-install-an-update.md)). Settings offers the updates there.
2. **Scia chooses the updater from its package** (`engine/updater-kind.ts`): the `.deb` by `resources/package-type` reading `deb`; the AppImage by its executable inside the `APPDIR` its runtime mounted, as the sandbox's refusal tells it (`isAppImage`, ADR 0027); Windows its installer. A run that is neither — a `linux-unpacked` folder — has no updater, and the log says `updates_off` with `kind: 'none'`.
3. **Every updater is set up alike** (`updater.ts`, `configuredUpdater`): the all-zero staging id given before it is read, so `.updaterId` is never made; electron-updater's own install on quit off; no download of its own; no downgrade.
4. **The `.deb` asks the administrator's password once, through the system's graphical prompt** (`SciaDebUpdater`): with none — only a plain `sudo` — it installs nothing and says so; otherwise it runs `dpkg -i` once through it. A refused password, or a failed install, leaves Scia as it was: logged (`updater_error`), the download kept in electron-updater's cache and offered again at the next check, and — at a restart to install — Scia started again on its old version (`Updates.finish`: an install that answers false owes a start). No `apt-get install -f`. When Scia is to start after it, `app.relaunch()` starts the installed executable.
5. **The AppImage is replaced in place** (`SciaAppImageUpdater`): `APPIMAGE` must be an absolute path, and both the file and its folder writable, before anything is touched; the new file is moved onto the old one's name (`Scia.AppImage`, which holds no version), so the file and every launcher that points at it start the new version. When Scia is to start after it, Electron's `app.relaunch({ execPath })` starts that file once this process has ended. At a plain quit nothing is started.

This supersedes ADR 0007's "Linux is not updated … When it is on, AppImage is what electron-updater updates": both packages update themselves.

## Alternatives considered

- **Only the AppImage updates itself** — the proposal. Rejected by the owner: a person who installed the `.deb` would be left on its version.
- **electron-updater's own installs.** Rejected: a `sudo` with no terminal, a second password prompt, an AppImage deleted before its replacement is known to fit, and a new Scia started under the old one's lock.
- **The `.deb` updated through the system's package manager** (a repository Scia publishes). Rejected: a repository is infrastructure the project does not have ("Zero infrastructure cost").

## Consequences

- A `.deb` update asks the person for the administrator's password at the quit, through the desktop's prompt (`pkexec` on most). Cancelled, Scia stays on its version and offers the update again six hours later; the prompt is not shown twice in one install.
- A desktop with no graphical prompt never installs a `.deb` update; the log says why. The person installs the new `.deb` by hand.
- An AppImage in a folder Scia cannot write — `/opt`, a read-only mount — is not updated; the log says why.
- electron-updater's cache on Linux is `~/.cache/scia-updater` (`updaterCacheDirName` in the packaged `app-update.yml`).
- Held by specs (`engine/updater-kind.test.ts`, `updater.test.ts`, `engine/updates.test.ts`) with electron-updater's own `AppAdapter` faked and the password prompt stubbed. An update from one release to the next, the prompt as drawn and the launcher after an AppImage update are for #412's hand run, with two builds and a local update host.
