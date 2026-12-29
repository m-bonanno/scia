# ADR 0028 — Whether a tray is shown, asked of the session bus at every close

- **Status**: accepted; since #740 (29 December 2026) the person says what a close does, and whether a tray is shown decides whether staying in it is offered; what this record says of a close holds where the question cannot be asked
- **Date**: 2026-11-30

## Context

Closing the window is a question (`engine/close-policy.ts`): Scia stays hidden while downloads run or wait **and** a tray brings the window back, and quits otherwise. Until #417 "a tray" meant a `Tray` made (`createSystemTray` answering one). On Windows that is a tray shown. On Linux it is not: Electron makes a StatusNotifierItem, and a desktop with no StatusNotifier host — GNOME without its extension, a bare window manager, CI's runner — shows it nowhere, and Electron does not say. There, a close with downloads running hid Scia where nobody could reach it but by starting it again (#13).

The owner decided on #13 (21 November 2026) that with no tray icon drawn, a close quits, also with downloads running, and they go on at the next start; and on #417 (30 November 2026), for a desktop where it cannot be told, "Esce (proposto)", and that it is asked through `gdbus`, "gdbus (consigliato)".

On this machine (Pop!_OS, COSMIC on Wayland, 30 November 2026), `gdbus call --session … IsStatusNotifierHostRegistered` answers `(<true>,)`; on a session bus with no StatusNotifierWatcher it exits 1 with `org.freedesktop.DBus.Error.ServiceUnknown`.

## Decision

1. **At every close, on Linux, main asks the session bus** whether `org.kde.StatusNotifierWatcher` has a host registered (`engine/tray-host.ts`: `TRAY_HOST_ASKED_ON`, `TRAY_HOST_QUERY`, `trayShown`). At every close, not once at boot: a panel that starts after Scia — Scia started at login — or restarts is read anew. Windows is not asked: a tray made is a tray shown.
2. **Through `gdbus`**, part of GLib, which every desktop that draws GTK has (`tray-host.ts`): a process main starts, with an environment of what finds the bus alone — `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `PATH`, `HOME` — and ended after `TRAY_HOST_LIMIT_MS` (1 s); gdbus's own timeout is 1 s too. Without `DISPLAY` it cannot start a bus of its own.
3. **Only `(<true>,)` is a tray shown.** No `gdbus`, no session bus, no watcher on it, a host not registered, an answer late or unreadable: no tray, and the close quits — also with downloads running, which the engine writes as it stops and takes up again at the next start (#13).
4. **The close waits for the answer after the window has hidden**, and what happened meanwhile has the last word: a quit begun, or the window brought back, during the ask decides nothing (`WindowCloser`). Main logs what it heard: `tray_host` with `shown` and `asked` (`not_made`, `not_asked`, `answered`, `no_answer`).

## Alternatives considered

- **A JavaScript D-Bus library in main.** Rejected by the owner: a dependency for one question a program of the system answers.
- **Asked once, at boot.** Rejected: a panel started later, or restarted, would be misread for the whole run.
- **Cannot tell taken as a tray shown.** Rejected by the owner: a Scia hidden where nobody can reach it is worse than a quit whose downloads go on at the next start.

## Consequences

- A close on Linux waits up to a second more before it decides; the window is already hidden.
- A desktop that draws only an XEmbed tray, with no StatusNotifierWatcher, counts as no tray: Scia quits there on a close, where Electron might have drawn its icon. None of the desktops Scia is tried on is such.
- Held by specs (`engine/tray-host.test.ts`, `engine/close-policy.test.ts`; `tray-host.int.test.ts` against a session bus of its own, on Linux) and by the Linux packages' smoke test: on CI's runner, which starts no session bus, a close with a download running quits, logs `tray_host` with `shown: false`, and the download goes on at the next start. A desktop that draws a tray is for #412's hand run.
