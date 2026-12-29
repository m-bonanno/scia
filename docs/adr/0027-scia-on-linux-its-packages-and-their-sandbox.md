# ADR 0027 — Scia on Linux: its packages, their sandbox, their smoke test

- **Status**: accepted; "on every PR" amended by #380 (ADR 0008's amendment of that number): a PR of docs alone skips the packages' smoke test with the Windows jobs
- **Date**: 2026-11-30

## Context

The owner moved Linux ahead of everything else on 27 November 2026 (#412): "Subito, prima di #214/#411", "Pacchetti provati, poi rilascio", "Qui e in CI". Until then the Linux packages were never built: the Release workflow's Linux job was turned off until Linux is tried (#73), [ADR 0008](./0008-the-delivery-pipeline.md) ran the E2E suite and the installer on Windows alone, and [ADR 0018](./0018-the-installer-refuses-an-older-version.md) left Linux untouched.

electron-builder 26.18.0 builds two packages for Linux x64 from `electron-builder.yml`: an AppImage and a `.deb`. Three facts of it shape them:

- **The AppImage's runtime.** The default toolset (`0.0.0`) is a runtime that loads `libfuse.so.2`, which Ubuntu 22.04 and later do not install. Toolset `1.0.3` (runtime 20251108) is static and mounts itself through `fusermount3`, which a desktop has; electron-builder's schema still calls the toolsets "Betas" (`app-builder-lib/scheme.json`, `toolsets.appimage`).
- **Its sandbox.** Chromium's sandbox needs unprivileged user namespaces, which Ubuntu 24.04 and later restrict to programs with an AppArmor profile. The `.deb` brings one (its `postinst` installs it, or makes `chrome-sandbox` SUID where namespaces do not work). The AppImage cannot: electron-builder's `AppRun`, the same for every toolset, adds `--no-sandbox` by itself when `unshare -Ur true` fails (`out/targets/appimage/appImageUtil.js:205-225`), and no option turns that off. With toolset `0.0.0` the AppImage's own desktop entry adds `--no-sandbox` too (`AppImageTarget.js:26-28`).
- **Its updates.** electron-updater 6.8.11 writes a new AppImage under a new name, after deleting the old file, whenever the running file's name holds a version (`out/AppImageUpdater.js:86-93`): a launcher pointing at `Scia-1.0.0.AppImage` would point at nothing.

## Decision

1. **Two packages, x64**: `Scia.AppImage`, its name with no version, so that an update replaces it in place (the owner: "Scia.AppImage (consigliato)"); and `Scia-<v>.deb`. One `latest-linux.yml` lists both.
2. **The AppImage uses toolset `1.0.3`** (the owner: "Sì, toolset 1.0.3 (consigliato)"): no `libfuse.so.2`, and a desktop entry with no `--no-sandbox`. The smoke test (point 5) tries it before every package is attached.
3. **No packaged Scia runs without its sandbox.** Main reads `--no-sandbox` before anything starts (`engine/sandbox-guard.ts`): a packaged Scia given it logs `sandbox_refused` with its cause, shows a box that says why, and exits 1 with no engine, window or tray. The box names the cause it knows. For an AppImage, main asks the system as `AppRun` does — `unshare -Ur true`, a process of its own with `PATH` alone in its environment, two seconds at most, failing or missing read as a refusal (`user-namespaces.ts`) — and only on this road: where the system refuses, `AppRun` gave the switch, and the box says so and points to the `.deb` on Debian or Ubuntu; elsewhere, and for any other package, the switch was typed, and the box says to start Scia without it. Scia is an AppImage when its executable runs from inside the `APPDIR` its runtime mounted, which a process started under it inherits. The refusal is the owner's ("(a) Rifiuta e spiega"; the check in Scia rather than a patched `AppRun`, "Controllo in Scia (consigliato)"). A run that is not packaged — `npm start`, the E2E suite — is never refused.
4. **No downgrade refusal on Linux** (the owner: "Resta solo Windows"): an older package installs over a newer Scia, as `apt` and a copied file let it. A removal — the AppImage deleted, `apt remove scia` — keeps the profile, as the Windows uninstaller does.
5. **A smoke test of both packages on CI's Ubuntu runner** (`apps/desktop/e2e/linux-packages.smoke.test.ts`, through the composite action `.github/actions/linux-smoke`): the AppImage's runtime read for `libfuse.so.2`; its files read for yt-dlp and its desktop entry; started with `--no-sandbox` and refused; started as it ships on a scratch profile, its renderers read under seccomp-bpf in `/proc`, a download, a quit by its window; deleted, the profile kept. Then the `.deb` installed with `apt-get`, the same, and removed. It runs on every PR and in a burn-in (`gates.yml`, `Packages smoke (Linux)`), and becomes a required check only after its burn-in and the owner's word. The release runs it on its own packages before attaching them, once #412's last PR turns the Linux release job on.
6. **The runner is made what a desktop has, and says so.** Where it restricts unprivileged user namespaces, the action lifts the restriction for its own run and writes a notice (the owner: "Togli il limite, dichiarato"); it installs `fuse3` if it is missing, and a window manager (`openbox`, `wmctrl`) to close Scia's window with the system's close message, as its X does — a page's own `window.close()` destroys the window with no close main can prevent. It starts no session bus: no tray host answers there.

This supersedes [ADR 0008](./0008-the-delivery-pipeline.md)'s "The E2E suite and the installer run on Windows alone: Linux is not tried and has no installer job (#28)" — the Linux packages have a smoke test; the E2E suite still runs on Windows alone — and [ADR 0018](./0018-the-installer-refuses-an-older-version.md)'s "Linux is untouched: … the Linux packages are not built (#73)": they are built, and the refusal stays Windows'.

## Alternatives considered

- **The AppImage with its runtime's default toolset.** Rejected: it does not start on a default Ubuntu 22.04 or later without `libfuse2`, and its desktop entry turns the sandbox off.
- **A patched `AppRun`** that refuses rather than adds `--no-sandbox`. Rejected by the owner: a file of electron-builder's own rewritten after the build, to keep in step with every version of it, where one check in main covers the AppImage, the `.deb` and a switch typed by hand.
- **The AppImage run without its sandbox where the system refuses it.** Rejected by the owner: the sandbox keeps the pages Scia shows apart from the person's files, and the `.deb` works there.
- **A versioned AppImage name.** Rejected: an update would leave its launcher pointing at nothing.
- **The window closed by the page's `window.close()` in the smoke test.** Rejected: it is not the road of the X (`.claude/gotchas/desktop.md`).

## Consequences

- Where the system refuses unprivileged user namespaces to programs without a profile — Ubuntu 24.04 and later by default — the AppImage does not start; the `.deb` does. Whether a person sees the box on such a desktop is for the hand run of #412.
- The AppImage's start on a default desktop install without `libfuse2` is held by reading its runtime, and by starting it on the runner, which is no default desktop.
- A burn-in runs three runs at a time, not four: five jobs each, fifteen of the twenty a free account runs at once. _Amended by #749, 29 December 2026:_ two, of seven jobs each.
- The smoke test lifts a kernel restriction on a runner thrown away after it; nothing of it reaches a person's computer.
- The tray on Linux (a desktop that draws none) and updates on Linux are #412's next PRs.
