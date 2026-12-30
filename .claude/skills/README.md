# The skills Scia is built with

None is in the repository: each computer installs them as their author gives them, unchanged. What is Scia's own is said in the documents they read, [`CLAUDE.md`](../../CLAUDE.md) and what it links, which win over a skill wherever the two differ.

## agent-toolkit's skills

[eai-org/agent-toolkit](https://github.com/eai-org/agent-toolkit) (MIT) refines an issue, plans it and hands the change over. Until 30 December 2026 Scia kept copies of fourteen of its skills, adapted (#413); the owner asked for the originals (#889). They are installed for the person, by the toolkit's own installer, from a clone that stays where it is:

```bash
git clone https://github.com/eai-org/agent-toolkit.git && cd agent-toolkit
git checkout 03361312b6c7b2e65e82ea04149956648260cd03
./install.sh --no-auto-update
```

- **The commit is named, and changed here**: a skill is a prompt that runs with the session's permissions, so a newer one is taken once what changed is read (`git fetch`, then `git diff` between the two), by `git checkout <commit> && ./install.sh` in the clone. For the same reason Scia's sessions do not turn on the toolkit's daily update by themselves: `--auto-update` is the person's choice.
- **On Windows** the skills are linked by junctions, which need no privilege.
- **Which one, and when**: [`review-flow.md`](../../docs/development/review-flow.md), "The toolkit's skills in every issue", "Before the code: the plan phase" and "What the skills are told here". A skill with `disable-model-invocation` in its frontmatter is started by a person alone, who types its name: `/fresh-eyes-review`, `/harden-artifact`, `/split-plan-tasks` and `/execute-plan-tasks` are among them. A session asks for it.
- **Not for Scia**: `run-nx-checks`, as Scia has no Nx; `agentify-project`, as its rules stay in `CLAUDE.md` (#413).
- **The toolkit's rules**, a second installer's, are not installed: they load into every session of every project.

## ViraUI's skills

[ViraUI](https://viraui.dev) publishes skills for whoever builds with it, and the root `CLAUDE.md`, "Nothing in the interface is made by hand", asks for them, and for no other design skill, before any change of the interface (the owner, 24 and 29 December 2026, #548, #759). Each computer installs them, for the person rather than the project, and nothing of them enters the repository.

```bash
npx skills add vira-soft/viraui-skills --global
```

- **Which one**: `viraui-design` for any change of the interface; `viraui-setup` for how ViraUI is loaded; `viraui-motion` for a transition; `viraui-a11y` for an audit; `viraui-breakui` to try a screen with the worst data. `viraui-explore` only when asked for.
- **They ask to look for updates** once in a session (`npx skills check`). An update is taken on the person's yes, and read first.
- **The specs of the installed version win over a skill's words**: `node_modules/@viraui/react/dist/specs/`; and the types win over a spec's example.
- **The canon wins** over a skill's taste: [`apps/renderer/CLAUDE.md`](../../apps/renderer/CLAUDE.md).

## Impeccable, the design skill

[Impeccable](https://github.com/pbakaus/impeccable) (Apache 2.0) refines the interface: `/impeccable critique`, `audit`, `polish`, `harden`, `clarify`. Each computer installs it, and git ignores it (the owner, 24 December 2026, #514). It reads two files at the root, [`PRODUCT.md`](../../PRODUCT.md) and [`DESIGN.md`](../../DESIGN.md), and its shared settings, `.impeccable/config.json`.

```bash
CI=1 npx --yes impeccable@4.13.20 install --providers=claude --scope=project
```

- **Once in each checkout**: a worktree does not see the main checkout's copy.
- **`CI=1`** keeps the installer from registering a program with the browsers it finds, which it otherwise does without asking and which only its browser extension uses.
- **It installs a hook** in `.claude/settings.local.json`, beside the guard of `.claude/settings.json`, which it leaves alone. The hook runs when a session starts, after each edit and at the end of a turn, outside the sandbox and the permission prompts, and can download the skill's engine into `~/.impeccable`. Add `--no-hooks` to go without it; `/impeccable hooks off` turns it off for the whole project.
- **It can start by itself**: its description loads into every session where it is installed, so a session asked for a change of the interface may choose it.
- **The canon wins**: [`apps/renderer/CLAUDE.md`](../../apps/renderer/CLAUDE.md) over the skill's taste. The interface is refined, not redesigned: no `bolder`, no `overdrive`. A finding that goes against a behaviour written there is a question for the owner.
- **`DESIGN.md` records what is there.** A PR that changes a token, a shared component or a measure it names changes it too; a spec holds its colours to `themes.css`. Its companion file, `.impeccable/design.json`, is not made: it would be a third copy of the same facts, for the skill's live mode alone.
- **A new version** is read before it is installed, and its number changed here.
