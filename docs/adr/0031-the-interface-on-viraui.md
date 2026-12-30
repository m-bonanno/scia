# ADR 0031 — The interface built with ViraUI

- **Status**: accepted
- **Date**: 2026-12-24

## Context

Scia's buttons, fields, menus and windows were drawn by hand in `apps/renderer`, each with its own Tailwind classes. The owner asked on 24 December 2026 for the whole interface to be built with [ViraUI](https://viraui.dev), a library of React components on Base UI, which another project of theirs already uses: "vorrei implementare viraUI correttamente al 100%" (#548).

ViraUI is not free software. npm says `UNLICENSED`, and the `LICENSE` of each package says "proprietary software", governed by [its terms](https://viraui.dev/terms-conditions). The terms, read on 24 December 2026 ("Last update: December 2026"), let anyone use the free packages at no cost, in commercial work too, and ship them as part of an application. They forbid copying, republishing or distributing the packages beyond that, removing their notices and reverse engineering them; of changing them they say nothing. The packages may be discontinued at any time, and whoever goes on using them accepts the terms as they are updated. Scia is MIT and its repository is public.

## Decision

1. **Every part of the interface is a ViraUI component, used through its own props** (the owner, #548). Scia writes its own only where ViraUI has nothing; the list is in [`CLAUDE.md`](../../CLAUDE.md), "Nothing in the interface is made by hand", and a new exception is the owner's to make. It arrives in the steps of #548, the first of which puts ViraUI under the interface as it is (#549).
2. **ViraUI's packages are used as they are published** (the team's, #549, from the terms). They are never patched, and no copy of them, or of what ViraUI's Studio exports, enters this repository: they come from npm at build time, and the page's bundle carries their code as part of Scia. A look that the props do not reach is one of ViraUI's documented `--vui-*` variables, set in `src/vira-overrides.css`; ViraUI's compiled class names are used nowhere.
   - _Amended by #759, 29 December 2026:_ no look is set over ViraUI's any more, by its `--vui-*` variables or by a rule (the owner: "non dobbiamo MAI fare override"). `src/vira-overrides.css` is gone, and a spec and lint keep it so. `Dialog.Indent`, which was used with a style of Scia's, is not used. What the props and the theme do not reach is left out, and asked of ViraUI's author.
3. **Exact versions** (the team's, #549). ViraUI's versions are dates, not semver, so a new one can change any look: Dependabot proposes `@viraui/*` and `@base-ui/react` together, and the pull request is read as a change of look.
4. **Scia's themes give ViraUI its colours** (the owner: "Forme Vira, colori Scia"). ViraUI's own `vira` theme lies underneath, unchanged, and `src/vira-theme.css` reads Scia's tokens into its variables once, so every theme and both variants follow. A spec holds the pairs.
   - _Amended by #606, 26 December 2026:_ and one set of corners, Corallo's, in every theme, from the same sheet.
5. **The charts packages come from the start** (the owner, "Sì"), though no screen draws a chart. Nothing imports them, so nothing of them is in the page.
   - _Amended by #909, 30 December 2026:_ the segment bar and a folder's bar are drawn with `Bar` of `@viraui/charts`, and are no longer on the list of point 1. The page's script gains 58 kB, 14 kB compressed: with `Bar` come parts of `@visx/shape`, `@visx/gradient`, `@visx/group` and d3 that it does not use.
6. **Tailwind leaves in two moments** (the owner, "Via del tutto alla fine"): its reset now, in ViraUI's favour; its theme and utilities once no control is left that is made by hand.
7. **Scia stays MIT, and says what is not** (the team's, #549, told to the owner). ViraUI's licence travels in the packages, in `resources/third-party/viraui/`, as yt-dlp's and mux.js's do, and the README names it. The Linux packages' `project_license` stays `MIT`: it means Scia's own code there, as it did with the two others.

## Alternatives considered

- **Scia's own controls on Base UI, MIT.** The behaviour without the look: every shape would still be drawn by hand, which is what the owner wants to stop doing.
- **ViraUI for the new pieces alone.** Two looks in one window, and two sets of rules. The owner asked for all of it.
- **ViraUI's look with ViraUI's colours.** Scia's nine themes would go. The owner kept them.

## Consequences

- **Scia depends on one publisher.** If ViraUI's packages were withdrawn from npm, no new Scia could be built until they were taken out: a copy cannot be kept in a public repository. The versions already released would go on working.
- **The terms can change under Scia**, and going on with ViraUI accepts the new ones: they are read again when a version is taken. This reading is the team's, not a lawyer's.
- **Leaving costs the interface.** The components would be written again, on Base UI or by hand. What would stay is the domain, the engine, the themes and the behaviours, with the specs that query by role and name.
- **A page that weighs more**: its script goes from 435 to 615 kB, 133 to 195 kB compressed, before any control is converted. It is read from the disk, not from the network.
- **A fork can build Scia as it is**, since npm gives ViraUI to anyone, and is bound by ViraUI's terms for what it ships.
