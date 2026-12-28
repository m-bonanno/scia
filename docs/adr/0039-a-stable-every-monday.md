# ADR 0039 — A stable every Monday, made from develop

- **Status**: accepted
- **Date**: 2026-12-28

## Context

A stable was made by a PR `develop` → `main`, merged on the owner's word, then a PR of `main` back into `develop`. The owner asked for one every week with nothing to press: "Prende quello che c'è diverso dalla release vera e lancia la pipeline", with no PR and no issue, and with all that is in beta, even from a minute before.

`main` is protected: only a PR with its checks green enters it. A workflow could open and merge one only with a key of the owner's kept in the repository, or with the setting that lets workflows approve PRs, both of which weaken what protects the branches (#76).

## Decision

1. **`main` is not needed for a stable.** `release.yml` runs every Monday, just before nine in Italy, and asks semantic-release for a release with `develop` as its one release branch (`--branches develop`): the commits since the last stable tag, under the number the betas already have, `v1.1.0` after `v1.1.0-beta.22`. The betas that follow are counted from it.
2. **Everything else is the pipeline as it was**: the gates on that commit first, then the tag and its notes, then the packages, each installed and tried before it is attached.
3. **Nothing new, nothing made.** A week of docs alone releases nothing.
4. **On another day by hand**: `gh workflow run release.yml -f stable=true`, on the owner's word.

## Consequences

- No person looks at a stable before it is out, and an installed Scia takes it by itself: a bad one is followed by a mended one, never taken back. What only a hand can see is seen on the betas, or after.
- When `develop` moves while the gates run, the run starts itself again on the new head.
- `main` stays at `v1.0.0`, and a merge into it still releases as before; it stays on the owner's word. Nothing merges back.
- It amends [ADR 0008](./0008-the-delivery-pipeline.md): a stable is installed over the previous one by a person after it is out, not before.
- No key was added and no protection changed; one job may start a workflow.
- The stable and the last beta are on one commit. Which of the two GitHub's feed lists first is not documented: an installed Scia that takes the betas may stay on that beta, the same program, until the next one. To be looked at on the first.
