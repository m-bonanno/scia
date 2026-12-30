# Review flow

Every pull request is reviewed by its author before it is opened, and merged on the owner's approval once CI is green. The team's review of every PR is retired (the owner, 21 December 2026, #502), and what ran it is out of the repository (#944). The reviews run in Claude Code with the skills each computer installs ([`.claude/skills/README.md`](../../.claude/skills/README.md)); the author's review is written on the PR, so the history of what was changed and why stays with it.

## The toolkit's skills in every issue

Every issue is worked with the skills of [eai-org/agent-toolkit](https://github.com/eai-org/agent-toolkit), small ones too (the owner, 30 December 2026, #903).

| When                                          | Skill                                                         | Started by  |
| --------------------------------------------- | ------------------------------------------------------------- | ----------- |
| An issue is taken                             | `fetch-ticket <N>`, into its folder of the planning directory | the session |
| Its PR needs the plan phase, below            | those of the plan phase                                       | the owner   |
| A rule or a runbook is written                | `compact-docs-writer`                                         | the session |
| The PR's body is written                      | `handover`, which calls `use-conversational-language`         | the session |
| The owner corrects how a session works        | `self-improve`                                                | the session |
| Something is explained to the owner, or asked | `explain-in-simple-language`                                  | the session |
| The work goes on in another session           | `prepare-prompt`                                              | the session |

**A skill the owner starts** says so in its frontmatter, by `disable-model-invocation` or "Invoke manually only". The session gives the owner the command to type, ready to paste, and takes another issue meanwhile. It never does the skill's work by other means.

## Before the code: the plan phase

The owner's decision of 27 November 2026 (#413): a phase before the code, on the skills of [eai-org/agent-toolkit](https://github.com/eai-org/agent-toolkit), used as the toolkit gives them (the owner, 30 December 2026, #889), so that a reader with a fresh context checks the requirements and the plan before any code is written, and the work lands in small PRs. It is for an issue whose PR will be standard or heavy ("The tier of a PR").

**A small fix of the engine skips it** (the owner, 30 December 2026, #903), though its PR is heavy at any size: `fetch-ticket`, the failing test first, `/code-review`. A new feature and a large change keep it.

```text
issue → requirements, hardened → plan, hardened → tasks, grouped by PR → one task per session → code-review → PR
```

1. **Requirements**: `/refine-ticket <N>` reads the issue and the code, asks what neither settles, and writes the "what".
2. **Hardened**: `/harden-artifact <path>`, in a session that did not write it, has a fresh reader check it against the issue and the code.
3. **Plan**: `/create-implementation-plan <path>` writes the "how", test first in every step, and is hardened the same way.
4. **Tasks**: `/split-plan-tasks <path>` groups the plan's steps into tasks, each group one PR, so one issue and one branch ([`git-flow.md`](./git-flow.md)).
5. **Built**: `/execute-plan-tasks <path>`, one task per session, committed on the group's branch once the gates are green; at the end of a group, `handover` writes the PR body.

### The tier of a PR

By the risk of what it changes, never by its size (the owner, 26 November 2026, #377):

- **Heavy**: code, not specs, of the engine, the domain or the contracts (`apps/server/src`, `packages/core/src`, `packages/contracts/src`), or of the desktop's main and preload (`apps/desktop/src`); the extension's manifest; the release config (`.releaserc.json`, `apps/desktop/electron-builder.yml`, `apps/desktop/build/`); what the installer packs (`apps/desktop/package.json`, `apps/desktop/scripts/fetch-tools.ts`, or a lockfile that moves a package needed at run time); a workflow; a release.
- **Light**: docs, Markdown, `.claude/` and specs alone, or a `chore` or `ci` that touches no runtime path (`apps/`, `packages/`, the lockfile).
- **Standard**: the rest.

### What the skills are told here

The skills are generic, and read a project's own documents for what they leave open. This is Scia's answer, and it wins over their text.

- **The ticket is the GitHub issue**, read with `gh issue view <N> --comments`, and nothing is written on it. Related tickets are the issues and PRs it links.
- **The planning directory** is `.claude/plans/` of the main checkout, one folder for each issue, `<N>-<slug>/`: every worktree shares it and git ignores it. It holds the requirements, the plan, their decisions logs and the reviews. Nothing of it is committed or pasted into an issue, a PR or a comment, a private link above all: what they have to say is written there in its own words.
- **A decision that is the owner's is never settled by a session**: what Scia does for whoever uses it, an exception to a rule of a `CLAUDE.md`, anything "Respect the hosts" decides. It is a blocking open question, with a recommended answer. The owner's answer is quoted in their own words and language, and logged in [`decisions.md`](../product/decisions.md) by the PR that delivers it.
- **Test first**, in every layer a change touches: each step or task that changes behaviour writes its failing test before the code, and holds it. Never a task of tests alone, after the code they cover.
- **A group of tasks is one PR**, so one issue and one branch cut from `develop`; the plan names the issue, or says that one is opened first.
- **The validation** is `SCIA_TEST_WORKERS=2 npm run gates`, one run at a time on the machine. The E2E suite and the smoke tests run in CI alone; a run of the real app is made as [`testing.md`](./testing.md), "Proving the real app", says.
- **The session that builds commits**, on its group's branch and once the gates are green, and opens the PR as [`git-flow.md`](./git-flow.md) says. The sessions that plan commit nothing.
- **The hand-over is the PR's body**, written from `.github/PULL_REQUEST_TEMPLATE.md` to `.claude/pr-bodies/<branch>.md`: the template wins over a skill's sections and length.
- **A lesson** goes to the rule, the runbook or the gotcha that governs it, in the PR that learned it.
- **A key is never read**: of a settings file or a `.mcp.json` a skill reads the names it needs, never a value under `env` or `headers`.

## The author's review

Before opening the PR, the author runs `/code-review high <branch>` on the pushed branch, and fixes what it finds. It is Claude Code's own review, which a session starts by itself (the owner, 30 December 2026, #889: "Sì, usa /code-review"); the toolkit's `/fresh-eyes-review`, which only a person can start, had this place until then, and is there for a second reading by a session that did not write the change. A blocking finding ("What is blocking") is fixed before the PR is opened; a non-blocking one is fixed in the PR when it takes ten lines or fewer, and tracked otherwise ("Non-blocking findings").

## The gates

One list, for the author before opening the PR and for CI on GitHub.

```bash
npm run gates
```

It runs `check:adr` (no two ADRs of one number: [`git-flow.md`](./git-flow.md), "Work in parallel"), `format:check`, `lint`, `typecheck`, `test` (with a reporter of dots) and `build`, in that order, and stops at the first that fails, naming it (`scripts/gates.mjs`). Its last line says what the run was, and CI writes it to the summary of its run, which the PR body links ([`testing.md`](./testing.md), "The gates' line"). Each can still be run alone while working. `SCIA_TEST_WORKERS=<n>` runs the tests on fewer workers: on the owner's machine the gates run with `SCIA_TEST_WORKERS=2`, one run at a time ([`git-flow.md`](./git-flow.md), "Work in parallel").

A PR that changes `scripts/runtime-paths.mjs`, or the `if`s of `gates.yml`, changes which required jobs its own run starts, since that run takes both from the PR's merge commit: it is read for every job having run on its own head, none skipped (#456).

With untracked files of other work in the tree, check the format of tracked files only while working: `git ls-files | xargs npx prettier --check --ignore-unknown`; the run before the PR is made without them ([`testing.md`](./testing.md), "The gates' line").

A PR that touches the app's runtime — `apps/desktop`, `apps/server`, `apps/renderer`, `packages/` — is also held by the E2E suite, which runs in CI's `E2E (Windows)` job, not on the owner's machine: it starts Electron, whose windows take the screen ([`testing.md`](./testing.md), #218). Read that job on the PR.

CI runs them on Ubuntu, and all but the ADR numbers, format, lint and types again on Windows, the system Scia ships for, with the E2E suite, on every PR that changes more than docs — a PR of docs alone, `.claude/` and Markdown files at the root runs the Ubuntu job alone, the others skipped and passing ([`testing.md`](./testing.md), "Where CI runs them"). A gate green here and red on one of CI's systems is red. "Quarantine (report only)" is not a gate ([ADR 0019](../adr/0019-specs-in-quarantine.md)): "CI is green" means every required check.

## What is blocking

A finding is blocking when it is one of:

1. a rule of this repository broken (`CLAUDE.md`, a sub-`CLAUDE.md`, an ADR, a runbook, `.claude/gotchas.md` and the area files its index names);
2. a bug;
3. a security hole;
4. a red gate;
5. a claim of proof in the PR body that is not true: something seen failing, what a spec holds, a run's or a sweep's result, a number measured;
6. a point of the linked issue neither delivered nor declared out of scope in the PR body.

Everything else is non-blocking: a suggestion, a question, something to track. Blocking is a fact, never a taste.

**Any other error of the PR body is mended, not reviewed again** (the owner, 26 November 2026, #373): a section of the template missing, a line of "How" the diff no longer matches. The author mends the body before opening the PR. The body reaches no history: the squash's is `Closes #N` ("Merging").

A red check on a spec the PR does not touch, with no cause in its diff, is handled as [`testing.md`](./testing.md), "No retries", says.

## Non-blocking findings

Not lost (the owner, 26 November 2026, #379). One inside the PR's scope that takes 10 lines or fewer is fixed in the PR. Any other is a checkbox that names its source — `- [ ] … (review of #N)` — in its area's follow-up issue: one open issue per `area:*` label, labelled `follow-up` ([`git-flow.md`](./git-flow.md), "Work in parallel"). Once an area's issue holds about five points, a batch PR takes them, ticks their boxes and closes it.

A wording point raised after the owner's approval goes into that follow-up issue, not into a commit after the approval (the owner, 24 November 2026, #337).

## Merging

| Pull request                                 | Merged when                                                                               | How                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------- |
| A work branch into `develop`                 | CI is green and the owner approves it                                                     | **squash**, the PR title becoming the commit |
| `develop` into `main` (a release)            | CI is green, **and the owner says so**                                                    | **merge commit**, never a squash             |
| `main` back into `develop` (after a release) | CI is green. The orchestrating session merges it, carrying only what was already reviewed | **merge commit**, never a squash             |

`main` and `develop` are protected on GitHub ([`git-flow.md`](./git-flow.md), "Repository settings"): GitHub merges a PR only with its checks green and **the owner's approval** (the owner, 20 November 2026, #76). A session never approves a PR. A PR anyone else opens is merged only after the owner approves it on GitHub, by the owner's own hand.

The two merge commits are what lets semantic-release count the next version from the last one ([`release-flow.md`](./release-flow.md)): squashing either breaks the count.

**A squash is given its own body: `gh pr merge <n> --squash … --body "Closes #N"`.** Left to GitHub, the squash's body is the message of every commit of the branch, and semantic-release's notes list each issue that body names: "closes #99" six times in `v1.0.0-beta.30` (#249). The title is the PR's, and the body names the issue once — and, for a breaking change, carries the `BREAKING CHANGE:` footer too, which says what breaks ([`release-flow.md`](./release-flow.md)) — and, for a revert, the line `This reverts commit <sha>.`. Nothing else goes there.

**After every merge into `develop` or `main`**, whoever merged reads that a Release run started for the merge commit, and starts one by hand when none has. The steps are in [`release-flow.md`](./release-flow.md), "A merge nothing released".

## A pull request from outside

**The team opens every PR** (the owner, 22 November 2026, #221): a PR from a fork is closed, kindly, pointing to an issue (`CONTRIBUTING.md`, "Pull requests come from the team"), and nothing of it is run. What follows stays the rule for the one case the owner may still make: a PR from outside the owner asked for on an accepted issue.

- **An issue first.** The PR closes an issue that explains the problem or the feature, and the `Linked issue` check fails it otherwise. **The owner chooses by hand** which issues are taken up (`status:accepted`).
- **CI waits for the owner.** Its workflows run only once the owner approves the run on the PR. Before approving it, the owner reads what the PR changes in `.github/`, `scripts/`, `.husky/`, the configs at the root and `package.json`/`package-lock.json`: those run on GitHub's runner.
- **Never run a contributor's code on the owner's machine outside a sandbox.** Not `npm ci` or `npm install`, not a gate, a test, a build, `npm start` or a harness, not a checkout with the hooks on: husky runs a `.husky/post-checkout` the PR adds, and a session started in the tree runs the hooks of the `.claude/settings.json` it carries. **The gates come from CI**, on GitHub's runners. The reviewers read the diff — `gh pr diff <N>`, and after `git fetch origin pull/<N>/head`, `git show <sha>:<path>`; a tree to read whole files in is made with `git -c core.hooksPath=/dev/null worktree add --detach <dir> <sha>`, and nothing in it is run.
- **Approved, CI green** → **the owner approves it on GitHub, by their own hand** — a session never approves a PR from outside — and it is squash-merged like any work branch. Only the owner's account merges: a contributor cannot. A push after the owner's approval drops it.
