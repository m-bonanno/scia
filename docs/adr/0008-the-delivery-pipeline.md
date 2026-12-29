# ADR 0008 — The delivery pipeline: what runs on a PR, a beta and a stable

- **Status**: accepted; the quarantine of a flaky spec (a skip) and "a red job is a red gate" amended by [ADR 0019](./0019-specs-in-quarantine.md): a quarantined spec runs in a job of its own, which is not a gate; "The E2E suite and the installer run on Windows alone" superseded by [ADR 0027](./0027-scia-on-linux-its-packages-and-their-sandbox.md): the Linux packages have a smoke test of their own; "A stable is installed over the previous stable … before the release PR is called done" amended by [ADR 0039](./0039-a-stable-every-monday.md): every Monday a stable is made with no PR, and tried over the previous one after it is out
- **Date**: 2026-11-20

## Context

Scia ships for Windows. On 20 November 2026 the pipeline was:

- **On a PR**, one job on Ubuntu: format, lint, types, the unit, integration and feature layers, the build (about 1 min 15 s). Nothing ran on Windows.
- **No E2E suite.** A change to the shell was proven by a harness driving the real app over the DevTools protocol, written for one PR and not committed: the speed limit, the notification when a download ends, the download folder and the AllDebrid connection were each proven once, and nothing held them afterwards.
- **On a merge into `develop` or `main`**, semantic-release tagged the commit at once. The required checks are not `strict`: a PR green against an older `develop` could be squashed into a commit no check had run on, and be published as a beta.
- **In a release**, the Windows installer was built and its files were checked to exist; nothing installed or started it. An updater that follows the betas ([ADR 0007](./0007-automatic-updates.md)) would have installed a broken one before anyone did.

The owner asked whether the pipeline had E2E, unit, integration, feature and smoke tests on every PR and release, and decided the open points on 20 November 2026, as four answers to multiple-choice questions (#90; the burn-in's ten runs are #93):

1. **The E2E suite is written with `playwright-core`'s Electron driver, run by Vitest** as a project of its own.
2. **The installer is installed and started in CI on every PR, and in every release before its files are attached.** A stable is still installed by a person over the previous stable: the update path is not the smoke test's.
3. **The gates run again on the commit a merge makes, before semantic-release tags it.**
4. **A new check is advisory until it has run ten times in a row green on CI, then it is required** on `develop` and `main`. No automatic retries. **Advisory means outside GitHub's branch protection, and nothing else** (the owner, the same day, #90): the team merges only with it green, and a release waits for it like any gate.

## Decision

### What runs where

| When                         | Job                                  | Runner           | What it runs                                                                                           |
| ---------------------------- | ------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------ |
| Every PR, and every release  | `Format, lint, types, tests, build`  | `ubuntu-latest`  | `npm run format:check`, `lint`, `typecheck`, `npm test` (unit, integration, feature), `build`          |
| Every PR, and every release  | `Windows tests, build`               | `windows-latest` | `npm test` and `npm run build`. Format, lint and types say the same on both systems and run once       |
| Every PR, and every release  | `E2E (Windows)`                      | `windows-latest` | The E2E suite, on the built app (#91)                                                                  |
| Every PR                     | `Installer smoke (Windows)`          | `windows-latest` | The smoke test, on an installer packaged from the PR's head (#92)                                      |
| Every release, after its tag | `Installer (Windows)`                | `windows-latest` | The installer with the release's version, the smoke test on it, and only then its files attached (#92) |
| Every PR                     | `Conventional title`, `Linked issue` | `ubuntu-latest`  | Unchanged                                                                                              |

- **The gates are one reusable workflow**, `.github/workflows/gates.yml`: it runs on every PR, and `release.yml` calls it on the push a merge into `develop` or `main` makes. **semantic-release runs only when it is green**: a red commit makes no tag and no release, and the next merge that mends it releases both.
  - _Amended by #95, 20 November 2026:_ a merge GitHub started no workflow for (#86's, `e470681`) is released all the same: a Release watch (`release-watch.yml`) starts the Release workflow on `develop`'s head every three hours when that head has none, and whoever merges into `develop` or `main` reads the merge's run ([`release-flow.md`](../development/release-flow.md), "A merge nothing released"). `main` is never started by a timer.
  - _Amended by #113, 20 November 2026:_ a third caller, `burn-in.yml`, started by hand, runs the gates several times on one commit for the burn-in of decision 4 — the installer's smoke test included, which the table gives to every PR only; a release's gates, pushed or started by hand, leave it out (`gates.yml`'s input `smoke`).
  - _Amended by #317, 24 November 2026, the team's:_ `burn-in.yml` also carries runs that are no burn-in — one for each commit of a throwaway branch on which an E2E spec's holds are seen failing, red by design; they count toward no job's ten ([`testing.md`](../development/testing.md), "A hold seen failing in CI").
  - _Amended by #380, 3 December 2026 (approved by the owner on 26 November 2026):_ a PR whose paths are all docs — under `docs/` or `.claude/`, or a Markdown file at the root — runs `Format, lint, types, tests, build` alone: `Windows tests, build`, `E2E (Windows)`, both smoke tests and the quarantine are skipped by their `if`, after a job `Changed paths` that is not a required check, and a job skipped that way passes its required check. A release's gates and a burn-in still run every job. The runs of #317 move to a workflow of their own, `e2e-files.yml`, which builds the app and runs only the E2E files it is named ([`testing.md`](../development/testing.md), "Where CI runs them", "A hold seen failing in CI").
  - _Amended by #750, 29 December 2026 (the owner's):_ a newer push to the same branch stops the gates of an older one's release, which semantic-release would publish nothing of ([`release-flow.md`](../development/release-flow.md), "Merges close together").
  - _Amended by #749, 29 December 2026 (the owner's):_ the E2E suite runs in three parts, `E2E (Windows, 1 of 3)` to `3 of 3`, each on a `windows-latest` of its own, and `E2E (Windows)` is a job on `ubuntu-latest` that passes only when all three did: the required check keeps its name. It took about 16 minutes on one runner, three times any other gate ([`testing.md`](../development/testing.md), "E2E").
- **Linux runs what does not need a desktop.** The E2E suite and the installer run on Windows alone: Linux is not tried and has no installer job (#28), and Electron there needs a virtual display. Ubuntu keeps finding what Windows forgives — a path written with `\`, a name whose case differs.

### The layers

| Layer       | Proves                                                                                                    | Runs                                     |
| ----------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Unit        | Rules, with no IO                                                                                         | Ubuntu and Windows, every PR and release |
| Integration | Adapters against a real HTTP host and a real disk                                                         | Ubuntu and Windows, every PR and release |
| Feature     | The engine's API through `app.request()`                                                                  | Ubuntu and Windows, every PR and release |
| E2E         | The built app, started as a person starts it, with a scratch profile and a free port, against local hosts | Windows, every PR and release            |
| Smoke       | The installer: installed silently, started, one download, quit, its log read, uninstalled                 | Windows, every PR and every release      |

- **The E2E suite is `playwright-core` under Vitest** (the owner's decision 1): a fifth Vitest project, `e2e`, outside `npm test`, which needs a build. `playwright-core` has no dependency and downloads no browser; its `_electron` driver starts the app and reaches both main and the page. The specs use what the other layers already have — `until` for a state, `startRangeServer` and `startAllDebridServer` for hosts. Each spec starts the app with a temporary profile (`--user-data-dir=`) and `--port=0`, the engine taking a free port: specs never meet each other, another session's runs or an installed Scia.
- **The smoke test is a script, not a spec**: what it drives is an installer and an installed exe, on a machine where it may install. It runs only on a CI runner, never on a person's computer, where an install replaces the installed Scia.
  - _Amended by #92, 20 November 2026:_ the smoke test is a spec, of a Vitest project of its own (`smoke`), not a script. What it drives is still an installer and an installed exe, but the installed exe is driven with the E2E suite's harness (`launchScia(profile, { executable })`), so that there is one way to start, drive and end the app, its bounds and its forced end included; the line above held that an installer called for a script, and the harness showed it does not. It still runs only on a CI runner: the spec refuses to start outside a Windows runner with `CI=true`.
  - _Amended by #115, 23 November 2026:_ the installed exe is no longer driven with `launchScia`. Its fuse `enableNodeCliInspectArguments` is off (the owner, #115), and playwright-core's Electron driver reaches main through `--inspect`: the smoke test starts the exe itself (`apps/desktop/e2e/installed.ts`), drives its page by Chromium's `--remote-debugging-port`, closes its window by the system's `WM_CLOSE`, and asks nothing of main — so that the exe tested is the exe shipped. The E2E suite keeps `launchScia` on the built app, which Electron's own exe runs with its fuses as they come.

### Keeping flaky specs out

- **No automatic retries**, in Vitest or in the workflows: a retry turns a failure into a pass and hides it. A failure is read; a spec that failed without a cause in the change is a bug of the spec or of the app, filed as an issue with its log.
- **A flaky spec is fixed, or quarantined** — skipped with the issue's number beside it — never run again until it passes. A quarantine is a debt the roadmap does not count as held.
- **The timing lessons of `.claude/gotchas.md` hold for the new layers**: a state is waited for with `until`, never a fixed sleep; a bound is set against a cold start on a CI runner, and against what the code does without the thing held; a rate is counted against a host that sends as fast as it is read.
- **A new job is advisory until its burn-in** (the owner's decision 4): it runs ten times in a row green on one commit, started by hand, before GitHub's branch protection requires it. Advisory is that alone: from its first run a red job is a red gate — the team does not merge on it ([`review-flow.md`](../development/review-flow.md), "What is blocking"), and the release's gates wait for it. An unstable spec it carries is therefore fixed or quarantined at once, not lived with. A job that fails its burn-in is mended first.

### What it costs

Nothing. The repository is public: GitHub's standard hosted runners, Linux and Windows, are free for it, and so are their minutes. `playwright-core` is free software (Apache-2.0). No larger runner, no paid service. Time is what it costs. Measured on #94: the Ubuntu job took 1 min 11 s to 1 min 22 s and the Windows job 1 min 24 s to 1 min 40 s, side by side, so a PR waits about a minute and a half, as before, and a beta, which waited for nothing until now, waits that long for its gates before its tag. Measured on #104: `E2E (Windows)` took 1 min 54 s to 1 min 59 s, beside the other two jobs (1 min 10 s to 1 min 53 s), so a PR and a beta's gates wait about two minutes. Measured on #111: `Installer smoke (Windows)` took 2 min 17 s to 3 min 26 s — its install alone 20 s to 44 s — beside the other three jobs, so a PR waits about two and a half to three and a half minutes. Estimated, until the first beta after #111 measures it (#120): a beta's installer job takes about a minute more than before, the smoke test running before its files are attached.

### What a person still does

- **A stable is installed over the previous stable, when there is one**, and run, before the release PR is called done: the smoke test installs on a clean runner, not over an earlier Scia. [`release-flow.md`](../development/release-flow.md), "Releasing", says so.
- **What the system draws and only a person sees** — a notification, the tray, a hand on the mouse, SmartScreen on a downloaded installer — stays with a person, as the roadmap lists it.
- **The author runs the gates before opening a PR** ([`review-flow.md`](../development/review-flow.md)): on Windows, the E2E suite too, once it exists (#91), when the change touches the app's runtime.

### The order it is built in

Four PRs, each closing its issue: the Windows job and the gates before a tag (#90); the E2E suite and its job (#91); the smoke test of the installer, on PRs and in the release (#92); the burn-in and the required checks (#93).

## Alternatives considered

- **`@playwright/test`**: its trace viewer and HTML report, at the cost of a second runner beside Vitest, with its own way of writing specs and retries to be turned off.
- **Committing the DevTools harnesses as they were**: no new dependency, and more code to keep — every wait, every selector and every launch written by hand.
- **The smoke test in releases only**: a packaging broken by a PR would be found after the merge, on a beta already tagged.
- **Releases as drafts, published after the smoke test**: the strictest, and a change to semantic-release's configuration and to the updater's assumptions (ADR 0007) for a gain the order "smoke, then attach" already gives — a release whose smoke test fails has no installer, and an updater has nothing to install.
- **Trusting the PR's checks on a merge**: a beta a few minutes sooner, from a commit no check ran on.
- **Required branches up to date before a merge** (`strict`): a merge of `develop` and another run for nearly every PR, with several sessions working at once.
- **The new checks required at once**: GitHub's protection changed before the job had shown it holds. A red job already blocks the team's merge and the release from its first run (decision 4), so an unstable spec does stop every session's PRs until it is mended or quarantined; what the burn-in still buys is that the branch protection — which binds every PR, a fork's and Dependabot's included, and is changed only on the owner's word — is changed for a job seen green ten times in a row.

## Consequences

- A PR to `develop` or `main` waits for jobs on two systems — four, with #91 and #92 — and a beta for its gates before its tag ("What it costs").
- A red new job blocks the team's merge and every beta from its first run, before it is required: one unstable Windows spec holds them all. The way out is to mend it, or skip it with the number of an issue that carries its log — never a retry.
- A merge whose commit is red publishes nothing; whoever merged it mends it in the next PR.
- The required checks changed in #93, on the owner's word, after the burn-in of run 44800307641 (ten runs green): `git-flow.md`, "Repository settings", lists them.
- A job's name is a required check's name: renaming one blocks every PR until the protection is changed with it.
