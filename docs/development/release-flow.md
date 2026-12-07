# Release flow

**semantic-release owns versioning.** Nobody writes a version: the commits on `develop` and `main` decide it.

## Channels

| Branch    | A merge produces                       | What is published                                                                                    |
| --------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `develop` | `vX.Y.Z-beta.N` (a GitHub pre-release) | The tag, its notes, the Windows installer, the Linux AppImage and `.deb`, and what the updaters read |
| `main`    | `vX.Y.Z` (a GitHub release)            | The same                                                                                             |

Which commit moves which number (`.releaserc.json`, the Conventional Commits preset — the parser commitlint checks titles with). This table is the one list of what each type releases; `CLAUDE.md` and [`git-flow.md`](./git-flow.md) point here (#114):

| Commit                                                                         | Release |
| ------------------------------------------------------------------------------ | ------- |
| `fix:`, `perf:`, `hotfix:`                                                     | patch   |
| `revert:`, with no scope, whose body says `This reverts commit <sha>.`         | patch   |
| `feat:`                                                                        | minor   |
| A `!` before the colon, whatever the type: `feat!:`, `fix(engine)!:`           | major   |
| A `BREAKING CHANGE:` or `BREAKING-CHANGE:` footer                              | major   |
| `chore:`, `docs:`, `ci:`, `test:`, `refactor:`, `style:`, `build:`, `release:` | none    |

- **A revert releases a patch only with its title and its line.** The preset reads a commit as a revert when its title starts `revert:` — with no scope — and its body says `This reverts commit <sha>.`, the full stop included, whatever the change it takes back. A `revert(scope):` title is not read as one, line or not, though commitlint accepts it and "A pull request" in [`git-flow.md`](./git-flow.md) asks for a scope where there is one: a revert's title takes none. A `revert:` title over any other body is a type with no rule, and releases nothing. A squash's body carries that line beside `Closes #N` ([`review-flow.md`](./review-flow.md), "Merging").
- **A breaking change is marked in the title, the body, or both, whatever the type.** The rule that makes it a major is in `.releaserc.json`, beside `hotfix`'s: the analyzer falls back on its own default rules only for a commit that none of ours matches, so `hotfix!:` was a patch until the breaking rule was ours too. The notes list a breaking change once, under "⚠ BREAKING CHANGES": with the footer's text when there is one, with the title's description when the `!` stands alone. The footer is where a breaking change says what breaks for whoever updates.

`scripts/release-rules.test.mjs` holds every row of this table and both points above, against `.releaserc.json` and the plugins semantic-release runs, and renders the notes of a breaking change. Until #251 the preset was Angular's, which read no `!`: a `feat!:` title passed commitlint and released nothing. The preset is `conventional-changelog-conventionalcommits` 9, a devDependency of its own: commitlint installs version 10, whose notes need `conventional-changelog-writer` 9, while `@semantic-release/release-notes-generator` 14 runs writer 8 — with 10, a release fails at its notes, and so does that spec. Dependabot does not offer the preset's major updates (`.github/dependabot.yml`): 10 comes with semantic-release 26, whose plugins run writer 9 (#368).

This is why PR titles are checked: a squash merge makes the title the commit, and the commit makes the version.

## The Release workflow (`.github/workflows/release.yml`)

1. **Gates** — on every push to `develop` or `main`: the gates of every PR (`gates.yml`, on Ubuntu and Windows), run again on the commit the merge made. A PR green against an older `develop` can still make a red commit; a red commit is not released, and the next merge that mends it releases both ([ADR 0008](../adr/0008-the-delivery-pipeline.md)). A merge pushed while an earlier run's gates are running makes that earlier run's semantic-release find the branch — `develop` or `main` — ahead of its commit: it releases nothing, green, and the later run releases both.
2. **Semantic release** — once the gates are green: reads the commits since the last tag of that channel, and if any calls for a release, creates the tag and the GitHub release with its notes. A push with nothing to release ends here, green.
3. **Installers** — for every tag step 2 made, beta or stable: one job on Windows (NSIS `.exe`) and one on Linux (`Scia.AppImage` and `Scia-<v>.deb`, x64; [ADR 0027](../adr/0027-scia-on-linux-its-packages-and-their-sandbox.md)), each one's packing fetching yt-dlp at the version and checksum `apps/desktop/src/engine/runtime-layout.ts` fixes (`scripts/fetch-tools.ts`), and refuses any other bytes (`beforePack`, [ADR 0009](../adr/0009-the-video-of-a-page.md)). Each job checks out the tag, builds, packages with the version passed in (`-c.extraMetadata.version`), checks the files exist and are not empty, **installs the packages on the runner and runs their smoke test** — on Windows the installer, started on a scratch profile, a download from a local host, quit, its log read, uninstalled ([`testing.md`](./testing.md), "The installer's smoke test"); on Linux the AppImage run and the `.deb` installed, each started sandboxed, used, quit and removed ("The Linux packages' smoke test") — and only then attaches them to the release: `Scia-Setup-<v>.exe`, its `.blockmap` and `latest.yml`; `Scia.AppImage` (which carries its own blockmap), `Scia-<v>.deb` and `latest-linux.yml`, which lists both — what the updaters read ([ADR 0007](../adr/0007-automatic-updates.md), [ADR 0029](../adr/0029-scia-updates-itself-on-linux.md)). A Linux job run with `installer_tag` for a tag older than #415 has no Linux smoke spec, and fails closed. electron-builder writes the last two because `electron-builder.yml` names this repository under `publish`; it uploads nothing itself (`--publish never`). The release is published before its files: for a few minutes — the job itself took between 1 min 39 s and 2 min 45 s in its first three runs, before it ran the smoke test — the newest release carries notes only, and an updater that reads it then tries again later. **A release whose smoke test fails keeps notes only**, for that system: nothing of it is attached, no updater is offered its package — the other system's job goes on (`fail-fast: false`) — and the next release mends it — the tag is never edited. A smoke test that failed without a cause in the release is filed with its log (`testing.md`, "No retries"), and once it is mended the files are built and attached again with `installer_tag`, below.

To build again the files of a tag: **Actions → Release → Run workflow**, with `installer_tag` set to the existing tag. A tag made before #83 has no `publish` in its `electron-builder.yml`: its run stops at the check of `latest.yml`; one made before #92 has no smoke test, and its run stops at that step: neither attaches anything.

### A merge nothing released

GitHub once recorded no push for a merge into `develop`. No workflow started, and the merge reached no beta until a person noticed and started the Release workflow by hand (#95). Two things catch it now:

- **Whoever merges reads the run.** After a merge into `develop` or `main`, `gh run list --workflow Release --commit <merge sha>` must list a run. When none has started a minute after the merge, the merger starts it with `gh workflow run release.yml --ref <develop|main>` and no `installer_tag`: the gates, then semantic-release, as the push would have done (`/team-review`, step 10).
- **The Release watch** (`.github/workflows/release-watch.yml`) does the same for `develop` every three hours. When `develop`'s head is more than ten minutes old and has no Release run, it starts one and leaves a warning on its own run. It also fails its own run, naming what it found, when the newest Release run on `develop`'s head ended any way but success — failed, never started, timed out or cancelled, also by a person — or a `v*` tag has no GitHub release or no notes ref — the case of "A tag pushed without its notes", below, which failed three runs in a row before anyone saw it (`scripts/release-health.mjs`, #185). It never watches `main`: a stable release is started by a person, on the owner's word. Two limits: any Release run on the head counts, even one started by hand with `installer_tag` only to rebuild files; and GitHub turns a scheduled workflow off after 60 days with no activity in the repository, which the watch's own runs do not count as. When it has been turned off, **Actions → Release watch** shows it, and it is turned on again there.

### A tag pushed without its notes

semantic-release pushes the new tag, then its notes, `refs/notes/semantic-release-<tag>`, and then makes the GitHub release. Once, GitHub refused the notes with a bare `(failed)` after it had taken the tag (#160): `v1.0.0-beta.20` stood on GitHub with no release, no installer and no notes. Every later run then stopped on `git tag v1.0.0-beta.20` because the tag existed, and #145 and #149 made no beta.

How to tell this case:

- a Release run failed in its "Semantic release" job, at the `semantic-release` step, on the push of the notes, or on a `git tag` of a tag that exists;
- `gh release list` has no release for that tag;
- `git ls-remote origin 'refs/notes/semantic-release-<tag>'` answers nothing.

Mending it moves a tag, so it is done **only on the owner's word**:

1. Delete the unreleased tag on GitHub: `git push origin --delete <tag>`. A session's guard asks the owner before it runs (`scripts/claude-guard.mjs`, `owner-tag`). This is allowed only because nothing was ever released under it: no GitHub release, so no installer and no `latest.yml` that an installed Scia could have read. A tag with a release is never touched (Rules).
2. Start the Release workflow on the branch whose run pushed the tag, with no `installer_tag`: `gh workflow run release.yml --ref <develop|main>`. semantic-release makes the tag again, on the branch's head, with everything merged since, then its notes and its release. Read that the release carries its installer and `latest.yml`, and that the notes ref is there.

On `main` the case does not show itself. semantic-release keeps a stable tag whatever its notes say (`get-last-release.js` in version 25), so the next run takes the unreleased stable as released and goes on, green: later runs never fail on `git tag`, and only the first run's failure, the missing release and the missing notes ref show it. A stable tag with no release is mended before the next merge into `main`, and before `main` is merged back into `develop`, whose next beta would otherwise be counted from the unreleased stable.

## Releasing

1. `develop` is green and holds what the release should contain.
2. Open a PR `develop` → `main`, titled `release: vX.Y.Z` (the number is a forecast; semantic-release decides), as [`git-flow.md`](./git-flow.md), "The two PRs that have no issue", says. Body: the user-facing changes. The team reviews it like any other ([`review-flow.md`](./review-flow.md)); it is merged only on the owner's word.
3. Merge it with a **merge commit**, never a squash: `main` must contain the very commits semantic-release reads, or the next version is computed wrong.
4. Read that a Release run started for the merge commit, and start it if none did ("A merge nothing released", above). Then wait for the workflow. Its smoke test has installed **the artefact, not the build** on a clean runner, started it, downloaded a file and read its log before attaching it ([`testing.md`](./testing.md), "The installer's smoke test"). What it cannot do is a person's: **install the stable from the release over the previous stable, when there is one**, on Windows and on Linux — the AppImage replaced and the `.deb` installed over the one before — launch it with `--user-data-dir=<scratch>`, download a file, read `logs/main.log` — the update path, which the clean runner never takes. On Linux that person is the owner. On Windows, where the owner has no computer any more, it is a beta tester, whose Beta report is the proof (the owner, 2 December 2026, #447; [the roadmap](../product/roadmap.md)'s key): a screenshot of Settings showing the new version, and the lines of `logs/main.log`, which the Beta report form asks for (the owner, 7 December 2026, #407). The form asks for its `boot` and `update_` lines, since `boot` gives the versions also after an installer run by hand (the review of #464). A run on Linux never proves Windows. An installed Scia updates itself ([ADR 0007](../adr/0007-automatic-updates.md)): one that finds a newer release downloads it while it downloads nothing else, and installs it at the quit from the tray, or at a close with nothing left — the version verified is then gone. A run that must keep it quits before an update is downloaded (`update_ready` in the log), or follows the stables while the newest release is a beta.
5. Merge `main` back into `develop` (a PR whose head is `main`, opened as [`git-flow.md`](./git-flow.md), "The two PRs that have no issue", says; merge commit), so the two branches share the release's merge commit and the next beta is counted from the stable. Nobody reviews this PR, and the orchestrating session merges it when CI is green: the "Merging" table of [`review-flow.md`](./review-flow.md) says why. **Before merging it, read the repository's setting** — `gh api repos/{owner}/{repo} --jq .delete_branch_on_merge`, run from the clone as it is written, must answer `false`; `main` is protected against deletion too, so the two guard each other (`gh api repos/{owner}/{repo}/branches/main --jq .protected`) — and never ask for the head to be deleted: the head is `main` ([`git-flow.md`](./git-flow.md), "Repository settings").

## Rules

- **`apps/desktop/package.json` stays at `0.0.0`.** The workflow injects the version. Never derive it from git inside the build: CI checkouts are tag checkouts.
- **Never edit or delete a published tag** — one with a GitHub release. A bad release is followed by a fixed one.
- **Never push a tag by hand.** A tag semantic-release did not make confuses its next computation. The only tag that may be deleted by hand is one semantic-release pushed and never released, on the owner's word ("A tag pushed without its notes", above).
- **Closed is not released.** An issue closes when its PR merges into `develop`; it has reached people when a stable release's notes list it.
- **Every release carries its packages and the updaters' files**, beta or stable, for Windows and, from #412, Linux (the owner, 20 November 2026, #82; 27 November 2026, #412): an installed Scia follows the stables, and the betas when its switch in Settings is on, and reads them from the releases. The repository is public, so GitHub's runners cost nothing.

## Not there yet

- **Auto-update of a stable.** An installed Scia updates itself from the releases of this repository ([ADR 0007](../adr/0007-automatic-updates.md)), and was seen to from a build of its branch to `v1.0.0-beta.13` (#82); no stable release exists yet, so none has been taken, and a Scia that follows the stables finds nothing until `v1.0.0`.
- **Signed installers.** Windows shows SmartScreen's warning for an unsigned `.exe`, at the first install; an update is not signed either, and is checked only against the SHA-512 of its release's `latest.yml` (ADR 0007).
- **Linux beyond one desktop.** The packages were tried by hand on Pop!_OS with COSMIC only (#412; [evidence](../product/evidence.md#linux)): a default Ubuntu desktop, GNOME and KDE, and an update from a GitHub release on Linux have not been seen.
- **The Windows installer's history.** It came out of CI three times on request (`v1.0.0-beta.10` to `.12`), and with every release from `v1.0.0-beta.13` on, with `latest.yml` and the blockmap (#83) — `v1.0.0-beta.13`'s run dispatched by hand, because GitHub recorded no push for the merge before it (#95). `v1.0.0-beta.10` and `v1.0.0-beta.12` were installed and run (#78), and `v1.0.0-beta.13` installed by the updater and run (#82).
