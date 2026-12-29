# Product

<!-- impeccable:product-schema 1 -->

What the design skill Impeccable needs to know of Scia ([how it is set up](.claude/skills/README.md)). It points to the rules and holds none: where it differs from [`docs/product/vision.md`](docs/product/vision.md), [`CLAUDE.md`](CLAUDE.md) or [`apps/renderer/CLAUDE.md`](apps/renderer/CLAUDE.md), they win.

## Platform

web

The interface is a web page, drawn by the Electron app on Windows and Linux. Its surfaces are for completing a task (the skill's "Operate" mode); none is there to persuade.

## Users

People who download big files, or many: ISO images, videos, archives, programs. They paste a link and want to forget about it. The window is often small and in a corner.

## Product Purpose

Any link, fetched over several connections at once and resumed when it breaks, with a minimal interface. It succeeds when nothing else is asked of the person after the paste. The promises, whole: `docs/product/vision.md`, "What it promises".

## Positioning

Browsers are slow and fragile at this; other download managers are powerful, heavy and full of options. Scia is one window, one field, one list — and, for who connects AllDebrid, one page of what is on that account — and its progress bar shows each connection filling its own stretch of the file.

## Operating Context

- The app stays in the system tray while downloads run, so the window is looked at in passing.
- Links arrive by paste, from the clipboard when that is switched on, or from a service the person connects (AllDebrid). The browser extension is not published yet.
- What Scia reaches outside itself: [`docs/product/integrations.md`](docs/product/integrations.md).

## Capabilities and Constraints

- What is built, and what is next: [`docs/product/roadmap.md`](docs/product/roadmap.md). What a person has seen working: [`docs/product/evidence.md`](docs/product/evidence.md).
- How each control behaves is settled in `apps/renderer/CLAUDE.md`, "Behaviour", much of it by the owner. A finding that contradicts it is a question for the owner, not a fix.
- Every extra feature has to earn its place, and one that needs a screen of its own most of all: only the AllDebrid page has ([ADR 0032](docs/adr/0032-the-alldebrid-page.md)).
- It collects nothing, and it respects the hosts (`CLAUDE.md`, "Respect the hosts").

## Brand Commitments

- The name is Scia; the mark is approved as it is, not redrawn (#81).
- The segment bar is the signature.
- Ten themes, each dark and light, chosen by the owner, whose own, Corallo, is the default: [`docs/design/themes.md`](docs/design/themes.md). The font is a choice apart: Scia's own, the system's, or one of two more (#723).
- The voice: `apps/renderer/CLAUDE.md`, "Copy".

## Evidence on Hand

Captures of the real app: [`docs/design/`](docs/design/README.md). There are no testimonials, user numbers or benchmarks: none is to be made up.

## Product Principles

1. Minimal is the product.
2. A dropped connection is not a lost download, and a file on the disk is never overwritten.
3. Forgiving: what throws bytes away asks first, and a failed add never clears what was typed.
4. Controls explain themselves; there is no manual.

## Accessibility & Inclusion

WCAG 2.2 AA, complete by keyboard, status changes said to a screen reader, reduced motion respected. The rules: `apps/renderer/CLAUDE.md`.
