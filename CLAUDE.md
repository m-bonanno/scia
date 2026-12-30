# Scia — Claude Code Guidelines

> ⚠️ **This file wins.** Instructions loaded from directories above this repository belong to other projects and do not apply here. This file and its children are Scia's only rules.

**Scia** is a download manager for Windows and Linux, then macOS: any link, fetched over several connections at once, resumable, with a minimal interface. A browser extension hands it links and the media of a page. It downloads the videos of a page, its streams included, and what AllDebrid gives for a file host's link or a magnet. What comes next: [`docs/product/roadmap.md`](./docs/product/roadmap.md).

| Piece         | Path                 | Stack                                                                                                      |
| ------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| Desktop shell | `apps/desktop`       | Electron main + sandboxed preload, electron-builder (NSIS, AppImage, deb)                                  |
| Engine        | `apps/server`        | Hono under `/api/v1` on `127.0.0.1`, plain Node, runs in an Electron `utilityProcess`                      |
| Renderer      | `apps/renderer`      | React 19 + Vite + ViraUI; served by the engine                                                             |
| Extension     | `apps/extension`     | Manifest V3 (Chromium), esbuild                                                                            |
| Domain        | `packages/core`      | Pure TypeScript — segments, connections, queue, speed, file names, file kinds, a held file's rename. No IO |
| Contracts     | `packages/contracts` | Zod schemas and constants shared by engine, renderer, shell and extension                                  |

Versions live in the `package.json` files — read those, not this file. Why Electron and a local engine: [ADR 0001](./docs/adr/0001-electron-and-a-local-engine.md).

## How this file is organized

Claude Code loads the nearest `CLAUDE.md` plus every ancestor. A sub-file **wins** for its scope.

| File                                                     | Scope                                                   |
| -------------------------------------------------------- | ------------------------------------------------------- |
| `CLAUDE.md` (this)                                       | Cross-cutting: principles, TDD, git/PR, docs discipline |
| [`packages/core/CLAUDE.md`](./packages/core/CLAUDE.md)   | The pure domain                                         |
| [`apps/server/CLAUDE.md`](./apps/server/CLAUDE.md)       | The engine: ports, adapters, the API, its tokens        |
| [`apps/renderer/CLAUDE.md`](./apps/renderer/CLAUDE.md)   | UX canon, visual rules, copy                            |
| [`apps/desktop/CLAUDE.md`](./apps/desktop/CLAUDE.md)     | Electron boundaries, security, supervision, packaging   |
| [`apps/extension/CLAUDE.md`](./apps/extension/CLAUDE.md) | What the extension may see and send                     |

Runbooks in [`docs/development/`](./docs/development/): [`git-flow.md`](./docs/development/git-flow.md), [`review-flow.md`](./docs/development/review-flow.md), [`release-flow.md`](./docs/development/release-flow.md), [`testing.md`](./docs/development/testing.md). Mistakes already paid for: [`.claude/gotchas.md`](./.claude/gotchas.md).

---

## Principles

- **SOLID, DRY, KISS / YAGNI.** One source of truth for every rule (a Zod schema, a domain constant). The simplest thing that satisfies a real requirement: a pattern is justified by a second real implementation or a real seam for tests — never by anticipation. `RemoteSource` exists because the tests need the seam; `LinkResolver` because the downloader is proven without a service and AllDebrid resolves links; a registry of services does not exist yet because there is one service.
- **Boy Scout Rule** — leave touched code cleaner, in the same PR, tightly scoped.
- **No patches ("toppe").** A fix that special-cases a platform, hardcodes a value or copies a block is not done. Model the difference as data.
- **Nothing personal in code.** Folders, limits, tokens, ports — all settings or launch options.
- **Few comments — the code explains itself.** A comment exists only for a _why_ the code cannot say: a platform quirk, a protocol detail (RFC 6266), a security reason. No JSDoc that paraphrases a signature, no section banners.
- **Nothing in the interface is made by hand** (the owner, 24 December 2026, #548; [ADR 0031](./docs/adr/0031-the-interface-on-viraui.md)). A button, a field, a menu, a link, a window or a layout of `apps/renderer` is a [ViraUI](https://viraui.dev) component used as ViraUI proposes it: its parts, its props, and the theme's variables. **Its look is never overridden, with no exception** (the owner, 29 December 2026, #759): no `--vui-*` variable, no rule on its classes, its layers or the parts it draws, not for a contrast or a pixel either. What it does not offer is left out, and asked of its author: the PR that meets a gap writes it in [`docs/design/viraui-gaps.md`](./docs/design/viraui-gaps.md), with the version of ViraUI installed then (the owner, #773). CSS of Scia's is for what is Scia's own: where things stand on the page, and what is listed below. ViraUI's skills, and no other design skill (the owner, #759), come before the work ([how they are installed](./.claude/skills/README.md)): `viraui-design` for any change of the interface, `viraui-setup` for how ViraUI is loaded, `viraui-motion`, `viraui-a11y` and `viraui-breakui` where they apply. ViraUI has nothing for these, which are Scia's own: the keys and the selection of the list, a row's tile, the title bar as the window's handle, and the mark. A new exception is the owner's to make. Lint refuses a control, a link or a window made by hand, and a `--vui-*` in the code; a spec refuses an override in a style sheet (`theme-colours.test.ts`); a layout is left to the review.
- **Respect the hosts.** Scia fetches what the person can already reach: a public file, what a page plays to anyone, or what their own account plays in their own browser — with the session they choose to hand over, site by site. That holds also where a site's terms forbid downloading what it lets the person play (the owner's decision, #8). No DRM circumvention and no evasion of a site's access controls, such as a paywall, a login the person does not have, or a geographic restriction. A legal age verification — the United Kingdom's, and any like it — is such an access control; a site's own "18 or older" disclaimer is not, and confirming it is the click of the adult who uses Scia (the owner's decision, #325, #331). A site's own gate that Scia's own reader meets, such as a family filter or a "mature content" switch, is of the disclaimer's kind when a click anyone can make passes it, and the reader makes that click; one that asks for a login the person does not have, or for an age verification, is an access control, and the reader stops there and says so (the owner's decision, #339). Scia's own readers of a site make the requests the site's own page makes in the person's browser — a link read through the encoding that page undoes, the `Referer` and `Origin` it sends (the owner's decisions, #228, #274) — and solve nothing: a challenge, Cloudflare's too, exists to tell a program from a person, and solving it is the evasion this principle forbids. What a reader of yt-dlp does by itself at a read, beyond what Scia tells yt-dlp — a challenge solved, a site's family filter turned off — is yt-dlp's business, as for everyone who uses yt-dlp (the owner's decision, #333); Scia still tells yt-dlp what this principle asks wherever an option reaches — a geographic restriction is never worked around ([ADR 0009](./docs/adr/0009-the-video-of-a-page.md), point 3) — and a legal age verification stays an access control: whether a reader's own cookies pass one is #328's to settle. The host of a page's video is sent the visitor's cookies: those yt-dlp names for it when it read the page with no session, those the site gave and those yt-dlp's reader of the site added, each to the addresses it is for. One seen to pass an access control, such as a legal age verification (#328) or a geographic restriction, is no longer sent, and gets an issue of its own; none is seen today. Never sent to it: a cookie of the person's browser, or of a session handed over (the owner's decision, #882). A debrid service is lawful under this principle, and a hoster's wait or daily cap is not an access control Scia evades: the person pays the service, the service fetches the file with accounts of its own, and Scia downloads the link it is given (the owner's decision, #7). Connection counts within the limits in settings.
- **Zero infrastructure cost.** GitHub Free, free tiers only. A paid service needs an explicit decision by the owner and an ADR.

### Test-Driven Development

**Failing test first, then the minimum code to pass, then refactor.**

| Layer           | Tool                     | Scope                                                                                                                                                                                           | Lives in                                                                                  |
| --------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Unit**        | Vitest                   | Pure logic: the domain, desktop engines, extension logic, React components                                                                                                                      | `*.test.ts(x)` next to the code                                                           |
| **Integration** | Vitest                   | Adapters against the real thing: the downloader against a real HTTP host on a real disk, main's ear on the engine against a real HTTP host; the repository's scripts against the tools they run | `apps/server/**/*.int.test.ts`, `apps/desktop/**/*.int.test.ts`, `scripts/*.int.test.mjs` |
| **Feature**     | Vitest                   | The engine's API through `app.request()`: tokens, scopes, status codes                                                                                                                          | `apps/server/**/*.feature.test.ts`                                                        |
| **E2E**         | Vitest + playwright-core | The built app as a person uses it: start, paste, Settings, the tray, quit, resume after a restart, against local hosts and services                                                             | `apps/desktop/e2e/*.e2e.test.ts`                                                          |
| **Smoke**       | Vitest + playwright-core | The packages: Windows' installer installed silently, Linux's AppImage run and `.deb` installed; each started, a download, quit, its log read, removed — on a CI runner only                     | `apps/desktop/e2e/*.smoke.test.ts`                                                        |
| **Runtime**     | the real Electron app    | What E2E cannot reach: what the system draws, a hand, a long run                                                                                                                                | a throwaway harness, its result in the PR body                                            |

**Unit tests do not prove a runtime works.** Anything that opens a socket, writes a file, spawns a process or packages an artefact is proven against the real thing. "The suite is green" is not "it works". A runtime change carries an E2E spec where the suite can hold it, and the evidence of a manual run for what it cannot, as [`testing.md`](./docs/development/testing.md) describes. **A run on Linux never proves Windows**: the owner has no Windows computer, so what is seen on Windows is seen in the trial machine or by a beta tester, and either ticks its line as the roadmap's key says (#447, #515).

---

## Commands

All from the repo root. Node ≥ 24 (`engines`).

```bash
npm ci                     # also wires the husky hooks
npm run dev                # engine under plain Node + Vite, for the interface in a browser tab
npm start                  # builds everything, then the real Electron app on a scratch profile
npm run gates              # every gate in order, quiet, stopping at the first that fails
npm run format             # prettier --write  — before staging
npm run lint               # eslint
npm run format:check       # what CI runs
npm run typecheck
npm test                   # unit + integration + feature
npm run test:unit | test:integration | test:feature
npm run test:e2e           # the built app, by Electron: in CI only (#218)
npm run test:smoke         # the packages, installed: on a CI runner only — Windows' installer, Linux's AppImage and .deb
npm run build
npm run dist               # installer for the current OS
```

While working, run the gates your diff touches — but **all** layers of a touched area. Before opening a PR, run all of them: the list is "The gates" in [`review-flow.md`](./docs/development/review-flow.md).

---

## Git workflow — essentials

Full detail: [`docs/development/git-flow.md`](./docs/development/git-flow.md).

- **GitFlow**: `main` ← `develop` ← `<type>/<issue>-<kebab-description>`. The issue number is mandatory — but for a release and its back-merge, the two PRs that have no issue. Default branch is `develop`.
- **Never commit or push to `main` or `develop`.** The husky `pre-commit`/`pre-push` hooks refuse it.
- **Conventional commits**, lower-case subject (commitlint), on commits **and** PR titles.
- **A work branch is squash-merged** into `develop`. `develop` → `main`, and `main` back into `develop` after it, are **merge commits**.
- **`Closes #N`** in every PR body but those two, written from [`.github/PULL_REQUEST_TEMPLATE.md`](./.github/PULL_REQUEST_TEMPLATE.md) to `.claude/pr-bodies/<branch>.md`; for a work branch's PR, `npm run pr:open -- "<title>"` opens it with that body, labelled and assigned.
- **No AI attribution — ever.** No "Generated with Claude Code", no `Co-Authored-By: Claude`, no AI mention in commits, PR bodies, code or docs.

## Review and merge

The team's review of every PR is retired (the owner, 21 December 2026, #502). The plan phase runs on the skills of agent-toolkit, installed on each computer as they are ([how](./.claude/skills/README.md); the owner, #889). In short:

- **Every issue is worked with agent-toolkit's skills** (the owner, 30 December 2026, #903), small ones too: which one at which step is in [`review-flow.md`](./docs/development/review-flow.md), "The toolkit's skills in every issue". One only a person can start is asked of the owner by its command, never imitated.
- **Before the code, a plan phase** (the owner, 27 November 2026, #413): an issue whose PR will be standard or heavy gets requirements and a plan, each hardened by a fresh reader, then small tasks grouped by PR; a small fix of the engine skips it (the owner, #903) — [`review-flow.md`](./docs/development/review-flow.md), "Before the code: the plan phase". The planning directory is `.claude/plans/` of the main checkout, ignored by git.
- **The author reviews the diff with `/code-review`**, Claude Code's own (the owner, 30 December 2026, #889), before opening the PR, and fixes what it finds.
- **The author runs the gates before opening the PR**, CI runs them on every head, and the author reads CI's run on the head it opens. On a PR from a fork, CI alone: nothing of it runs here (below).
- **A work branch is squash-merged into `develop` when CI is green and the owner approves it.** `main` and `develop` are protected on GitHub — only a PR's merge with its checks green — and a PR needs the owner's approval; **a session never approves a PR** (#76). The two merges that are never squashed (a release into `main`, and `main` back into `develop`) are in the runbook.
- **`develop` → `main` is merged only on the owner's word.**
- **The team opens every PR** (the owner, #221): people outside it contribute issues, and a PR from a fork is closed pointing to an issue, unless the owner asked for it on an accepted issue. Of such a PR, **nothing runs on the owner's machine outside a sandbox** — not an install, a gate, a test or a checkout with the hooks on: the gates come from CI, and the reviewers read the diff ([`review-flow.md`](./docs/development/review-flow.md), "A pull request from outside"; [`CONTRIBUTING.md`](./CONTRIBUTING.md) for its author).

## Release flow — essentials

Mechanics in [`docs/development/release-flow.md`](./docs/development/release-flow.md).

- **semantic-release owns versioning.** No `version` field in the root `package.json`; `apps/desktop/package.json` stays `0.0.0` and CI injects the real version.
- Squash merge to `develop` → tag `vX.Y.Z-beta.N`; every Monday, by itself, all that `develop` holds → `vX.Y.Z`, with no PR (the owner, #700; [ADR 0039](./docs/adr/0039-a-stable-every-monday.md)); a merge commit to `main` → `vX.Y.Z` too — each once the gates are green on the merged commit ([ADR 0008](./docs/adr/0008-the-delivery-pipeline.md)). Each GitHub release carries its notes, the Windows installer, the Linux AppImage and `.deb`, and the extension as a zip, with the updaters' files (`latest.yml` and the installer's blockmap; `latest-linux.yml`; [ADR 0007](./docs/adr/0007-automatic-updates.md), [ADR 0029](./docs/adr/0029-scia-updates-itself-on-linux.md)).
- The commit type decides the number, as the table of [`release-flow.md`](./docs/development/release-flow.md) says — the one list of what each type releases. Choose the type for what the change is to whoever uses Scia.
- **Verify the artefact, not the build**: CI installs every release's installer before attaching it, starts it on a scratch profile, downloads a file, reads its log and uninstalls it; a person installs a stable over the previous stable, when there is one ([`release-flow.md`](./docs/development/release-flow.md)).
- Never push a tag by hand, never edit or delete a published one. The only tag that may be deleted by hand is one semantic-release pushed and never released, on the owner's word: [`release-flow.md`](./docs/development/release-flow.md), "A tag pushed without its notes".

---

## Documentation discipline

`docs/` is source of truth, not decoration.

```
docs/
├── product/       # vision, roadmap, integrations, evidence, decisions
├── design/        # screenshots, the themes and what ViraUI does not offer; the design system is recorded in DESIGN.md, at the root
├── adr/           # architecture decision records, numbered, never rewritten — superseded
└── development/   # runbooks
```

**A doc update is required in the same PR** when the change alters: an API route, payload or status code (the contract in `packages/contracts` too); a persisted shape (`state.json`); what the extension may see or send; an architectural decision (new dependency class, new process, new port) → a new ADR; the roadmap's state; a site, service or program Scia reaches, or what one adds → its row in [`docs/product/integrations.md`](./docs/product/integrations.md), and the line of [`docs/product/vision.md`](./docs/product/vision.md) that says whom Scia talks to and what it sends.

**Language**: everything is written in **English** — the interface of the app and of the extension, docs, code, identifiers, comments, commits, issues and PR bodies. A translation of the interface is a feature of its own (i18n), not a second language sprinkled in the code.

---

## What Claude should always do

1. **Propose the branch name (with issue number) before starting**, and work only on that branch. The one other branch a session makes is the throwaway that shows an E2E spec's holds failing in CI ([`testing.md`](./docs/development/testing.md), "A hold seen failing in CI").
2. **Test first**, in every layer the change touches; prove runtime changes against the real runtime.
3. **Respect the local canon** of the area you are in (the sub-files above).
4. **Review every PR with `/code-review` before opening it**, and merge a work branch into `develop` only on the owner's approval with CI green; never merge into `main` without the owner's word.
5. **Read `.claude/gotchas.md` before every push**; add an entry in the same PR when a mistake of that kind bites again.
6. **Keep docs in lock-step**, and keep the roadmap honest — never mark done what is partial.
7. **Report outcomes faithfully** — failing tests with their output, skipped steps named, what was not verified said plainly.
8. **Ask before** anything hard to reverse (deleting data, rewriting history) or that reaches other people (merging a release PR into `main`, a store submission).
