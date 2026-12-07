# Review flow

Every pull request is reviewed by a team of senior roles before it is merged, with one exception named under "Merging". The reviews run locally, in Claude Code, each as an independent agent; their text is posted on the PR, so the history of why something was approved or sent back stays with the PR.

Run it with `/team-review <PR number>`.

## Before the code: the plan phase

The owner's decision of 27 November 2026 (#413): a phase before the code, from the skills of [eai-org/agent-toolkit](https://github.com/eai-org/agent-toolkit) vendored in `.claude/skills/`, so that a reader with a fresh context checks the requirements and the plan before any code is written, and the work lands in small PRs. Review rounds on a written PR cost CI and several roles each, up to four or five per PR on 24 November 2026 (#337). The review on the PR stays as this runbook says.

```text
issue → requirements, hardened → plan, hardened → tasks, grouped by PR → one task per session → PR → /team-review
```

1. **Requirements**: `/refine-ticket <N>` reads the issue and the code, asks what neither settles, and writes the "what".
2. **Hardened**: `/harden-artifact <path>`, in a session that did not write it, has a fresh reviewer check it against the issue and the code.
3. **Plan**: `/create-implementation-plan <path>` writes the "how", test first in every step, and is hardened the same way.
4. **Tasks**: `/split-plan-tasks <path>` groups the plan's steps into tasks, each group one PR, so one issue and one branch ([`git-flow.md`](./git-flow.md)).
5. **Built**: `/execute-plan-tasks <path>`, one task per session, committed on the group's branch once the gates are green; at the end of a group, `handover` writes the PR body and the PR is opened and reviewed with `/team-review`.

Requirements, plans and their decisions logs live in the issue's planning home, `.claude/plans/<N>-<slug>/` in the main checkout, which every worktree shares and git ignores: they can hold a private link, so nothing of them is committed or pasted into an issue, a PR or a comment. What a skill changes for Scia, and the skills left out with their reasons: [`.claude/skills/README.md`](../../.claude/skills/README.md).

The phase runs before the code of an issue whose PR will be of the standard or heavy tier ("The tier of a PR"); a light one goes straight to its branch. Which issues it covers is the team's reading of the owner's word, theirs to change. Its sessions follow one another (a writer, a hardener, one per task) and count toward "at most two sessions at once" ([`git-flow.md`](./git-flow.md), "Work in parallel"). It is tried first on #412, whose session plans with it: the review rounds and blocking findings of #412's PRs have to be compared with those of the PRs before, in #412.

## The team

| Role              | Reviews, as its tier allows                                                                                                                                                                                            | Definition                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Tech lead         | **always** — and owns `.github/`, `scripts/`, root tooling, `.claude/`, ADRs, runbooks, the evidence and the decisions log                                                                                             | `.claude/agents/tech-lead.md`         |
| Backend engineer  | the domain, the contracts, the engine, the desktop shell                                                                                                                                                               | `.claude/agents/backend-engineer.md`  |
| Frontend engineer | the renderer, the extension                                                                                                                                                                                            | `.claude/agents/frontend-engineer.md` |
| Product designer  | what a person sees or reads: the renderer's interface, the extension's pages, a string of the interface                                                                                                                | `.claude/agents/product-designer.md`  |
| Product manager   | in every tier: a `feat`, a breaking change of any type, the roadmap, the vision, the integrations, the README, an issue with the owner's acceptance points, a principle of the root `CLAUDE.md`, a release into `main` | `.claude/agents/product-manager.md`   |

### The tier of a PR

The owner's decision (#18, changed on 26 November 2026 by #377): the review goes where the risk is, not where the size is. `npm run review:roles -- <PR>` (`scripts/review-roles.mjs`) prints the PR's tier and its roles, each with its reason, from its paths and its title's type; the paths of each tier and area are in its lists. **It is run from `develop`'s checkout, pulled first, never from the PR's branch**: a PR that changes the script would otherwise be tiered by the lists it brings.

- **Heavy**, at any size: download and state code (the engine, the domain and the contracts), the desktop's main and preload, the extension's manifest, the release config, what the installer packs (Electron's version, and the script that fetches the shipped yt-dlp: the owner's answer on #397, 27 November 2026; and a `package-lock.json` that moves a package a workspace needs at run time, one the lockfile does not mark `dev`, as `npm run review:roles` reads it: the owner's answer on #407, the same day), the workflows, and a release into `main`. Every role the table names for its paths, and the backend engineer for such a lockfile, as for `apps/desktop/package.json`.
- **Light**: docs, `.claude/` and specs only, or a `chore` or `ci` that touches no runtime path. The tech lead alone, and the product manager where its line of the table says so, in one pass: nobody is called in.
- **Standard**: the rest. Every role the table names for its paths — but a PR of 20 changed lines or fewer outside docs, `.claude/` and specs is the tech lead's alone, who calls a role in when the change needs that eye (the owner's answer on #377, 26 November 2026). The script names whom the paths would call.

A breaking change — a `!` before the title's colon, whatever its type — keeps its tier and calls the product manager (the owner's answer on #397, 27 November 2026).

Three things no path tells are added by the session, `--add <role>`:

- an issue with the owner's acceptance points — a point the owner must see, try or say before the merge — → `product-manager`;
- a change to a principle of the root `CLAUDE.md` → `product-manager`. The file itself calls nobody: about a quarter of the PRs since 19 November 2026 touched it, most for the flow and the tooling (the owner's answer on #397, 27 November 2026);
- a string of the interface outside the renderer's and the extension's pages → `product-designer`.

A call-in is a line of its own at the top of the tech lead's review — `Call in: product designer — the add bar's placeholder now says what a link may be` — and is repeated in its answer. The orchestrating session starts that role in the same round, before the verdict; the role reviews as in any other PR, and its verdict counts.

## The gates

One list, for the author before opening the PR and for CI on GitHub. The tech lead reads CI's run on the head under review, in every round, instead of running them again on the owner's machine: "Rules", below. On a PR from a fork, CI's run is the only one: "A pull request from outside".

```bash
npm run gates
```

It runs `check:adr` (no two ADRs of one number: [`git-flow.md`](./git-flow.md), "Work in parallel"), `format:check`, `lint`, `typecheck`, `test` (with a reporter of dots) and `build`, in that order, and stops at the first that fails, naming it (`scripts/gates.mjs`). Its last line says what the run was, and CI writes it to the summary of its run, which the PR body links ([`testing.md`](./testing.md), "The gates' line"). Each can still be run alone while working. `SCIA_TEST_WORKERS=<n>` runs the tests on fewer workers: on the owner's machine the gates run with `SCIA_TEST_WORKERS=2`, one run at a time ([`git-flow.md`](./git-flow.md), "Work in parallel").

A PR that changes `scripts/runtime-paths.mjs`, or the `if`s of `gates.yml`, changes which required jobs its own run starts, since that run takes both from the PR's merge commit: it is read for every job having run on its own head, none skipped (#456).

With untracked files of other work in the tree, check the format of tracked files only while working: `git ls-files | xargs npx prettier --check --ignore-unknown`; the run before the PR is made without them ([`testing.md`](./testing.md), "The gates' line").

A PR that touches the app's runtime — `apps/desktop`, `apps/server`, `apps/renderer`, `packages/` — is also held by the E2E suite, which runs in CI's `E2E (Windows)` job, not on the owner's machine: it starts Electron, whose windows take the screen ([`testing.md`](./testing.md), #218). Read that job on the PR.

CI runs them on Ubuntu, and all but the ADR numbers, format, lint and types again on Windows, the system Scia ships for, with the E2E suite, on every PR that changes more than docs — a PR of docs alone, `.claude/` and Markdown files at the root runs the Ubuntu job alone, the others skipped and passing; it runs them once more on the commit a merge makes, before that commit is released ([`testing.md`](./testing.md), "Where CI runs them"). A gate green here and red on one of CI's systems is red. "Quarantine (report only)" is not a gate ([ADR 0019](../adr/0019-specs-in-quarantine.md)): "CI is green" means every required check.

## What is blocking

This is the one definition; role files and `CLAUDE.md` point here. A finding is blocking when it is one of:

1. a rule of this repository broken (`CLAUDE.md`, a sub-`CLAUDE.md`, an ADR, a runbook, `.claude/gotchas.md` and the area files its index names);
2. a bug;
3. a security hole;
4. a red gate;
5. a claim of proof in the PR body that is not true: something seen failing, what a spec holds, a run's or a sweep's result, a number measured;
6. a point of the linked issue neither delivered nor declared out of scope in the PR body.

Everything else is non-blocking: a suggestion, a question, something to track. Blocking is a fact, never a taste.

**Any other error of the PR body is mended, not reviewed again** (the owner, 26 November 2026, #373): a section of the template missing, a line of "How" the diff no longer matches, a rule about the body not followed. The role notes it ("What a review looks like"), the author mends the body before the verdict — on a PR from outside, the session that runs `/team-review` mends it, since the verdict does not wait on a contributor for a body no history keeps — and the verdict names what was mended; no round starts for it. The body reaches no history: the squash's is `Closes #N` ("Merging").

A red check on a spec the PR does not touch, with no cause in its diff, is not a round of review: it is handled as [`testing.md`](./testing.md), "No retries", says, and the verdict holds for the head once its required checks are green. #173 spent its third round on the speed limit's spec (#43).

## Rules

- **Independent.** A reviewer gets its role file, the PR and the issue it closes, never the author's reasoning: an agent handed a conclusion returns it confirmed. What the owner asked for belongs in the issue, where every reviewer reads it.
- **Read-only.** Reviewers do not edit, commit, push or comment. Each writes its review to a file outside the repository, in a folder of its own that the other roles are told not to read, and answers with its verdict; the orchestrating session posts the files as they are and applies the fixes. On a PR from a fork they run nothing of it either — no script, harness, install or gate: "A pull request from outside".
- **The team verdict is deterministic**: approved only if no role has a blocking finding, and it holds for one head commit.
- **Changes requested** → the fix lands on the same branch as new commits, never a force-push. Every round is posted, and the rounds after the first are lighter (the owner, 21 November 2026, #187):
  - **A fix that touches only specs or the PR body** is reviewed by the roles that blocked, each resumed so that it checks its own findings, and by no other. The title is not the body: a fix that changes the title's type or its `!` has its roles decided again, as any other fix does.
  - **Any other fix**: the roles are decided again on the whole diff, by `npm run review:roles` (a fix can reach a heavy path or a new area, or grow past 20 lines); every role that blocked reviews again, resumed so that it checks its own findings; a role that had approved reviews again if the fix changes its area; a role the fix newly involves reviews for the first time.
- **The tech lead reads CI's run on the head it reviews**, in every round — every required check, with its numbers — once the run has ended, and runs no gate on the owner's machine (the owner, 21 November 2026, #187; for the first round too, 26 November 2026, #380): CI runs them on that head anyway, and a third run on the owner's loaded machine broke specs. CI green on the head is a condition of the merge in any round ("Merging").
- **Nothing unreviewed is merged.** A commit pushed after the approval — a non-blocking finding taken at the last moment — is reviewed before the merge. The roles are decided again on the whole diff, as after a fix: a late commit can change the tier. A title whose type or `!` changes after the approval has its roles decided again in the same way, even with no commit. Then the tech lead reviews it; so does every role of that set whose area the commit, when there is one, changes; and a role of that set that had not reviewed the PR yet reviews all of it. The verdict is posted again for the head. None of this applies to a merge of `develop`: the next rule does.
- **A merge of `develop` into an approved branch keeps the verdict when it brings in only `develop`** (the owner, 26 November 2026, #374). Right after it, `npm run check:merge` (`scripts/merge-check.mjs`) compares the branch's own lines before and after the merge (`git diff -U0 … | git patch-id --stable`), and makes the merge again with `git merge-tree`, under the branch's attributes. The same lines, and the merge git makes by itself: the session posts the script's line on the PR and the verdict again for the merge commit, and CI on it decides — if the head the script names as the merge's first parent is the head the verdict holds for. Other lines, or a merge git would not make by itself — a conflict resolved by hand, a merge edited: the tech lead reads the merge commit, as the script's line names the read, and the verdict is posted for it. On a PR from outside, the script runs from `develop`'s checkout on the merge's sha (`npm run check:merge -- <sha>`, after `git fetch origin pull/<N>/head`): nothing of the PR is run ("A pull request from outside").
- **A wording point raised after the approving verdict goes into its area's follow-up issue**, not into a commit after the approval (the owner, 24 November 2026, #337): such a commit is a round of its own, above. A finding that is blocking ("What is blocking") is not a wording point: it is fixed, and its commit reviewed.
- **Non-blocking findings are not lost** (the owner, 26 November 2026, #379). One inside the PR's scope that takes 10 lines or fewer is fixed in the PR. Any other is a checkbox that names its source — `- [ ] … (review of #N)` — in its area's follow-up issue: one open issue per `area:*` label, labelled `follow-up` ([`git-flow.md`](./git-flow.md), "Work in parallel"). It is added before the approving verdict, which links the issue. Once an area's issue holds about five points, a batch PR takes them, ticks their boxes and closes it; right after its merge, its session moves every box left unticked into the area's next follow-up issue, opening one if none is open. A verdict that asks for changes names none: its findings are still being fixed.
- **A blocking finding the author contests goes to the owner.** The orchestrating session never overrules a reviewer; it fixes, or it asks.
- **Every review teaches.** A blocking finding that a checklist would have prevented becomes a line under "Lessons" in that role's file, or a gotcha, in the PR that fixes it: an entry in the area file `.claude/gotchas.md`'s index names for its paths, or in `.claude/gotchas.md` itself for a general one.

## The team verdict

Posted at the end of every round, as its last comment — before the fixes of a new round as before a merge:

```markdown
## Team verdict

**Approved** | **Changes requested** — for `<head commit>`.

- Tech lead: approve (round 2)
- Backend: approve (round 1)
- …

Body mended: <what, in a few words>
Follow-ups: #N
```

`Body mended:` is left out when no role noted the body. The last line is `Follow-ups: none` when an approving verdict leaves nothing to track, and is left out of a verdict that asks for changes.

## Merging

| Pull request                                 | Merged when                                                                                                                                       | How                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| A work branch into `develop`                 | the team approves its head and CI is green                                                                                                        | **squash**, the PR title becoming the commit |
| `develop` into `main` (a release)            | the team approves, CI is green, **and the owner says so**                                                                                         | **merge commit**, never a squash             |
| `main` back into `develop` (after a release) | CI is green. The one PR nobody of the team reviews: it carries only what was reviewed on its way into `main`. The orchestrating session merges it | **merge commit**, never a squash             |

`main` and `develop` are protected on GitHub ([`git-flow.md`](./git-flow.md), "Repository settings"): GitHub merges a PR only with its checks green and **the owner's approval** (the owner, 20 November 2026, #76). The team's PRs are opened from the owner's account, which cannot approve its own PR: they are merged with the admin bypass of that review (`gh pr merge --admin`), on what this table says — the team's verdict, CI, and for a release the owner's word. **A PR anyone else opens is merged only after the owner approves it on GitHub, by the owner's own hand**: the table's conditions, and then that approval.

The two merge commits are what lets semantic-release count the next version from the last one ([`release-flow.md`](./release-flow.md)): squashing either breaks the count.

**A squash is given its own body: `gh pr merge <n> --squash … --body "Closes #N"`.** Left to GitHub, the squash's body is the message of every commit of the branch, and semantic-release's notes list each issue that body names: "closes #99" six times in `v1.0.0-beta.30` (#249). The title is the PR's, and the body names the issue once — and, for a breaking change, carries the `BREAKING CHANGE:` footer too, which says what breaks: with a `!` in the title alone, the notes print only the title ([`release-flow.md`](./release-flow.md)) — and, for a revert, the line `This reverts commit <sha>.`, without which the preset reads no revert and releases nothing for it (`release-flow.md`). Nothing else goes there.

**After every merge into `develop` or `main`**, whoever merged reads that a Release run started for the merge commit, and starts one by hand when none has. GitHub once recorded no push for a merge, and nothing was released (#95). The steps are in [`release-flow.md`](./release-flow.md), "A merge nothing released".

## A pull request from outside

**The team opens every PR** (the owner, 22 November 2026, #221): a PR from a fork is closed, kindly, pointing to an issue (`CONTRIBUTING.md`, "Pull requests come from the team"), and nothing of it is run. What follows stays the rule for the one case the owner may still make: a PR from outside the owner asked for on an accepted issue.

- **An issue first.** The PR closes an issue that explains the problem or the feature, and the `Linked issue` check fails it otherwise. **The owner chooses by hand** which issues are taken up (`status:accepted`), and asks for a PR from outside on the issue itself; any other PR from outside is closed with a sentence on why.
- **CI waits for the owner.** Its workflows run only once the owner approves the run on the PR. Before approving it, the owner reads what the PR changes in `.github/`, `scripts/`, `.husky/`, the configs at the root and `package.json`/`package-lock.json`: those run on GitHub's runner.
- **Never run a contributor's code on the owner's machine outside a sandbox.** Not `npm ci` or `npm install` (install scripts), not a gate, a test, a build, `npm start` or a harness, not a checkout with the hooks on: husky runs a `.husky/post-checkout` the PR adds, and a session started in the tree runs the hooks of the `.claude/settings.json` it carries. **The gates come from CI**, on GitHub's runners, as for every PR: the tech lead reads that run, on the head under review, and reports its numbers. The reviewers read the diff — `gh pr diff <N>`, and after `git fetch origin pull/<N>/head`, `git show <sha>:<path>`; a tree to read whole files in is made with `git -c core.hooksPath=/dev/null worktree add --detach <dir> <sha>`, and nothing in it is run. Evidence of a real run is the contributor's, in the PR body; seeing it again takes a sandbox (a throwaway virtual machine).
- **`/team-review <N>`** as for any PR, roles, rounds and verdict alike: `npm run review:roles` reads the PR through GitHub's API and runs nothing of it. The reviews are posted on the PR; **the team verdict is posted on the linked issue too**, with each blocking finding on a line of its own, so that whoever follows the issue sees what stands between it and a merge.
- **Changes requested** → the contributor fixes them on the same branch, as new commits, and the next round runs on the new head when the owner starts it. A PR whose findings stay unanswered is closed by the owner.
- **Approved, CI green** → **the owner approves it on GitHub, by their own hand** — a session never approves a PR from outside — and it is squash-merged like any work branch. Only the owner's account merges: a contributor cannot. A push after the owner's approval drops it. CodeQL's three required checks never run on a PR from a fork, so the owner takes them off `develop`'s protection for the merge, as [`git-flow.md`](./git-flow.md), "Repository settings", says with its read-back.

## What a review looks like

Each role answers in this shape, posted on the PR under its own header (`## Tech lead review`, `## Backend review`, …):

```markdown
Call in: <role> — <why> (the tech lead alone, only when it calls a role in: "The tier of a PR")

**Verdict: APPROVE** | **Verdict: CHANGES REQUESTED**

### Blocking

- `path/to/file.ts:42` — what is wrong, the rule or the failure it causes, what would fix it.

### Non-blocking

- Suggestions, questions, things to track in an issue.
- Body: an error of the PR body that is not a claim of proof, for the author to mend ("What is blocking").

### Checked

- What was read and run, with numbers where there are numbers.
```

"None." is a valid content for a section. A review with a blocking finding is `CHANGES REQUESTED`; without one it is `APPROVE`.

## When roles disagree

Two roles asking for opposite things is settled by the tech lead's synthesis: a rule of the repository beats an opinion, and inside an area its owner decides. What is not settled there goes to the owner as a question, not into the code as a compromise.
