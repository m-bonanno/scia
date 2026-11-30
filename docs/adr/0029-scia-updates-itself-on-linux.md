# ADR 0029 — Scia updates itself on Linux, the AppImage and the .deb

- **Status**: accepted
- **Date**: 2026-11-30

## Context

[ADR 0007](./0007-automatic-updates.md) made Scia update itself from this repository's releases where a release carries an installer for its system, and left Linux out: "Linux is not updated … When it is on, AppImage is what electron-updater updates." [ADR 0027](./0027-scia-on-linux-its-packages-and-their-sandbox.md) built two Linux packages, `Scia.AppImage` and `Scia-<v>.deb`, and one `latest-linux.yml` that lists both. Asked which of them update themselves, the owner answered on 30 November 2026: "AppImage e .deb" (over the proposal "solo l'AppImage").

electron-updater 6.8.11 has an updater for each, and each does something Scia does not want at its install:

- **`DebUpdater`** (`out/DebUpdater.js:27-62`) asks for the administrator through the first of `gksudo`, `kdesudo`, `pkexec` and `beesu` it finds, and through a plain `sudo` when there is none — which waits for a password on a terminal Scia does not have. After a failed `dpkg -i` it runs `apt-get install -f -y`, which asks the password a second time.
- **`AppImageUpdater`** (`out/AppImageUpdater.js:71-111`) deletes the running file before it knows the new one can take its place, and starts the new file at once — while the old Scia still holds the single-instance lock — or, at a plain quit, runs it once with `APPIMAGE_EXIT_AFTER_INSTALL`.
- **Its own choice of updater** (`out/main.js:51-62`) reads `resources/package-type` for the `.deb` and otherwise takes any Linux run for an AppImage, by an `APPIMAGE` that a process started under an AppImage inherits. And electron-builder writes `package-type` into the resources every Linux target shares (app-builder-lib 26.18.0, `FpmTarget.js:131-140`): an AppImage packed after the `.deb`, and the `linux-unpacked` folder, hold `deb` too.

## Decision

1. **Linux is one of the systems that update themselves** (the owner): `SELF_UPDATING_PLATFORMS` in `@scia/contracts/bridge`, with the same checks, betas switch, idle download, quit path and restart as on Windows ([ADR 0007](./0007-automatic-updates.md), [ADR 0015](./0015-a-restart-to-install-an-update.md)). Settings offers the updates there.
2. **Scia chooses the updater from its package** (the team's, #419; `engine/updater-kind.ts`): Windows its installer; on Linux the AppImage first, by its executable inside the `APPDIR` its runtime mounted, as the sandbox's refusal tells it (`isAppImage`, ADR 0027), whatever its resources say; then the `.deb`, by `resources/package-type` reading `deb`. Anything else has no updater, and the log says `updates_off` with `kind: 'none'`. A `linux-unpacked` folder reads `deb` and would be taken for the `.deb`; a local build's is at `0.0.0`, which never updates (`updatesApply`), and no release ships one.
3. **Every updater is set up alike** (the team's, #419; `updater.ts`, `configuredUpdater`): the all-zero staging id given before it is read, so `.updaterId` is never made; electron-updater's own install on quit off; no download of its own; no downgrade; no web installer on Windows.
4. **The `.deb` asks the administrator's password once, through the system's graphical prompt, for one `apt-get install -y --no-remove <file>`** (`SciaDebUpdater`; the prompt and its one ask are the team's, #419; `apt-get` the owner's, below; `--no-remove` the team's, #420). apt resolves the package's dependencies before it unpacks anything, and may install those it lacks from the system's own repositories, as root; it removes none of the person's packages for it: a version that would need a removal is refused. With no graphical prompt — only a plain `sudo` — nothing is installed, and the log says so. **A refused password, a missing dependency, a removal it would need or apt's lock held by another program leave Scia as it was**: logged (`updater_error`), the download kept in electron-updater's cache and offered again at the next check, and — at a restart to install — Scia started again on its old version (`Updates.finish`: an install that answers false owes a start). **A post-install that fails after the unpack** — electron-builder's `after-install.tpl`, whose last command, `apparmor_parser --replace`, is not guarded — **leaves the new version half-configured**, as `dpkg` would, and apt asks for `--fix-broken`. When Scia is to start after it, `app.relaunch()` starts the installed executable. The prompt holds main, with no bound, until it is answered: main has hidden the window and stopped the engine by then.
5. **The AppImage is replaced in place, in one step** (the team's, #419; `SciaAppImageUpdater`): `APPIMAGE` must be an absolute path; the download is copied beside the old file, in its folder, made executable and written to the disk, then renamed onto the old one's name (`Scia.AppImage`, which holds no version), so the name is never empty — a folder Scia cannot write, or a copy that fails, leaves the old file as it was — and the file and every launcher that points at it start the new version. **Every start of an AppImage after this process ends goes through its own file** (`engine/relaunch.ts`): its executable runs inside the mount its runtime made, which is gone by then. So the restart after an update, and the start owed after an install that failed, are `app.relaunch({ execPath: APPIMAGE })`, with Scia's own switches. At a plain quit nothing is started.

This supersedes ADR 0007's "Linux is not updated … When it is on, AppImage is what electron-updater updates": both packages update themselves.

## Alternatives considered

- **Only the AppImage updates itself** — the proposal. Rejected by the owner: a person who installed the `.deb` would be left on its version.
- **electron-updater's own installs** (the team's, #419). Rejected: a `sudo` with no terminal, a second password prompt, an AppImage deleted before its replacement is known to fit, and a new Scia started under the old one's lock.
- **The `.deb` updated through a repository Scia publishes** (the team's, #419). Rejected: a repository is infrastructure the project does not have ("Zero infrastructure cost").

- **`dpkg -i` alone for the `.deb`.** Rejected by the owner ("apt-get install (Recommended)", 30 November 2026): a missing dependency is found only after the unpack, and leaves the package half-installed and apt broken, which is not "Scia as it was". A post-install that fails is not mended by either (decision 4).

## Consequences

- A `.deb` update asks the person for the administrator's password at the quit, through the desktop's prompt (`pkexec` on most). Cancelled, Scia stays on its version and offers the update again six hours later; the prompt is not shown twice in one install.
- A desktop with no graphical prompt never installs a `.deb` update; the log says why. The person installs the new `.deb` by hand.
- An AppImage in a folder Scia cannot write — `/opt`, a read-only mount — is not updated; the log says why.
- A `.deb` update may install the dependencies a new version needs from the system's repositories, under the same prompt; one that would need a package removed is refused, and the person installs it by hand.
- A `.deb` whose post-install fails is left half-configured until the person runs `apt --fix-broken install`: not seen, and #412's hand run does not try it.
- electron-updater's cache on Linux is `~/.cache/scia-updater` (`updaterCacheDirName` in the packaged `app-update.yml`).
- Held by specs (`engine/updater-kind.test.ts`, `engine/relaunch.test.ts`, `updater.test.ts`, `engine/updates.test.ts`) with electron-updater's own `AppAdapter` faked and the password prompt stubbed, and by `updater.int.test.ts` on Linux: a real copy and rename, the download on another filesystem than the AppImage. An update from one release to the next, the prompt as drawn and the launcher after an AppImage update are for #412's hand run, with two builds and a local update host.
