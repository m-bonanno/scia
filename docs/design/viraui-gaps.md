# What ViraUI does not offer Scia

Scia uses [ViraUI](https://viraui.dev) as ViraUI proposes it and never overrides its look (the root [`CLAUDE.md`](../../CLAUDE.md)). What is missing or wrong is written here as it is met, and asked of ViraUI's author (the owner, #773). Each entry can be copied into an issue as it is.

**How an entry is made**, in the PR that meets the gap:

- the next number, never used again, and a title that says the gap;
- **Version**: that of `@viraui/react` installed when it was met (`node_modules/@viraui/react/package.json`);
- **Kind**: _bug_, _missing_ or _docs_;
- **Checked**: _in the package_, read in its code or its specs at that version, or _in use_, seen in Scia;
- what happens, where Scia met it, what Scia does meanwhile, and what is asked. Where it comes from Base UI, which ViraUI is built on, it is said.

An entry is not deleted. Once a version answers it, **Answered** names that version, and what Scia did meanwhile is taken out in the same PR. At every update of ViraUI the open entries are read again.

## Components

### 1. A clamped text loses the tops and the tails of its letters

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in use, and in the package
- **What happens**: `ClampText render={<Text />}`, the use its document gives, hides what overflows, and `Text` trims its box to the height of the capitals (`text-box: trim-both cap alphabetic`). What rises over the capitals, or falls under the line, is cut.
- **Where**: the version in the title bar, and every name cut short (#771).
- **Meanwhile**: `trim={false}` on each text that is clamped (`components/cut-text.tsx`).
- **Asked**: that `ClampText` turn the trim off by itself, or that its document say to.

### 2. `Select`, `NumberField` and `Textfield` have one height

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package
- **What happens**: `Button` and `Switch` have a `size`, these three have none, by choice ("chrome is fixed medium", says the usage of `Textfield`): they are 40px high beside a `Button` of 32px. A `--vui-*` variable changes it, which Scia sets none of.
- **Where**: the rows of Settings, where "Change…" is lower than the menus and the numbers under it (#772); the search beside the filters, where opening it moves the list by 8px.
- **Meanwhile**: nothing; the heights differ.
- **Asked**: `size="s"` on the three.

### 3. What scrolls in a `ScrollArea` cannot be reached

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package
- **What happens**: `ref` gives the outer box, not the part that scrolls, and that part takes a Tab stop once it overflows — by choice, says its document on accessibility, and by Base UI's hand — with no way to say no. A list that is one Tab stop of its own then has two.
- **Where**: the list, the AllDebrid page and Settings (#556).
- **Meanwhile**: `components/scroll-room.tsx` finds the part as the first child and takes its `tabindex` off each time it comes back. It is the piece of Scia most likely to break at an update.
- **Asked**: a `viewportRef`, and a prop that leaves the Tab stop out where the contents can take the focus.

### 4. A bar without a measure stands still where less motion is asked

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in the package
- **What happens**: `LinearProgress value={null}` moves a part of 40% of the track. Under `prefers-reduced-motion` the reset stops every animation, and the still part reads as 40% done.
- **Where**: a magnet or a link the service is asked about (#537).
- **Meanwhile**: an empty track there (`components/unmeasured-bar.tsx`).
- **Asked**: a look of its own for that case, which does not read as a share done.

### 5. A button that waits lets the press through

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in use, and in the package
- **What happens**: a `Button` with `loading` has `pointer-events: none`: a press on it lands on what is under it. The second click of a double click on a button in a row selects the row.
- **Where**: the buttons of the list's rows (#638).
- **Meanwhile**: `components/waiting-button.ts` compares the pointer's place with the button's box.
- **Asked**: that the button keep the press and do nothing with it.

### 6. A button that asks "are you sure?" in its own place

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package
- **What happens**: nothing keeps, for a button whose word changes, the width of the wider of its words. The line folds as the word changes, or the button moves from under the pointer.
- **Where**: "Forget", "Disconnect", "Clear completed" and the selection's buttons, which ask at the first press and act at the second.
- **Meanwhile**: `components/confirm-button.tsx`, and classes of Scia's for the two words in one cell (`.word` in `styles.css`). A row's icon buttons still grow into their question.
- **Asked**: a button of two states that keeps the wider width, or the way ViraUI would do it.

### 7. A tooltip for hundreds of controls

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package, and the time in use when ViraUI came in (#548), not measured again since
- **What happens**: `Tooltip.createHandle` shares one tooltip among many triggers, but each control still needs a `Tooltip.Trigger` of its own. One for each almost tripled the first drawing of 500 rows.
- **Where**: the list of downloads (#548).
- **Meanwhile**: `components/tips.tsx`, one `Tooltip` opened over whatever carries `data-tip`.
- **Asked**: one tooltip that listens for a whole region, with no trigger for each control.

### 8. The page keeps a layer of its own under `Dialog.Indent`

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: the rule in the package, its effect in use
- **What happens**: `Dialog.Indent` keeps `will-change: transform` while no sheet is open, and the text of the whole page loses its subpixel rendering.
- **Where**: around the page, for the sheet of Settings.
- **Meanwhile**: it is not used (`app/vira-providers.tsx`).
- **Asked**: `will-change` only while a sheet opens, moves or closes.

## `Toast`

### 9. The focus of a notice past the limit is lost

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in use
- **What happens**: a notice past the limit is made `inert`. If it held the focus, the focus goes to nothing. The last one dismissed leaves it on nothing too, when Tab had reached it and not F6 or a press. Both are Base UI's.
- **Where**: `features/notices/notices.tsx` (#765).
- **Meanwhile**: Scia gives the focus to the newest notice, or to the field.
- **Asked**: that it be handed to the newest, and a place to say where the last one's goes.

### 10. A notice told again stays behind the others, unheard

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package, and in use
- **What happens**: `add` with the id and the words of a notice already shown updates it in its place, by Base UI's choice: it stays where it was in the stack, and as its words are the same a screen reader is told nothing.
- **Where**: `features/notices/use-notices.tsx` (#765).
- **Meanwhile**: the old one is closed first, but when it is the newest already, and its title is a new node each time.
- **Asked**: an option that brings it back in front and says it again.

### 11. A notice still shown is read twice as its container changes

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in use, not with a screen reader
- **What happens**: what is announced is drawn anew when `Toast.Portal`'s `container` changes, and when the keyboard's focus leaves the notices, so it may be announced again. It is Base UI's.
- **Where**: the notices move into the sheet of Settings while it is open, as a modal sheet hides the rest from a screen reader (#765).
- **Meanwhile**: nothing.
- **Asked**: that an alert already announced not be announced again.

### 12. No place for an icon in a `Toast.Banner`

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package
- **What happens**: `Toast.Banner` has no slot for an icon and no tone: one fits only inside `title`, where it is part of what is announced. A failure looks as a confirmation does.
- **Where**: Scia's notices, which had a red icon before (#765).
- **Meanwhile**: the icon is left out.
- **Asked**: a `startAddon`, or a `tone`.

### 17. A `ToggleGroup` does not go on more lines

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package, and in use
- **What happens**: `ToggleGroup` draws its own `Stack` in one row, and takes neither `wrap` nor another `render` for it. Where its buttons do not fit, the last goes past the edge of the window.
- **Where**: the filters over the list, "All", "In progress" and "Completed" with their counts: at 320px, the smallest window enlarged to 200 %, the last is cut from about 200 downloads (#888).
- **Meanwhile**: `ToggleTextButton`s in a `Stack` with `wrap`: three Tab stops, with no arrows between them.
- **Asked**: `wrap` on `ToggleGroup`.

### 18. The bars of the charts do not move, nor round a corner without a measure

- **Version**: 2026.21.0 (`@viraui/charts`) · **Kind**: missing · **Checked**: in the package
- **What happens**: no spec of the charts says how a bar grows to its new width. `BarRounded` rounds chosen corners, but takes its width in pixels alone, so that a line as wide as its row has to be measured; `Bar` takes a share.
- **Where**: the segment bar and a folder's (`features/downloads/stretches.tsx`, #909).
- **Meanwhile**: `Bar` with a `transition` on its width, given by a class of Scia's, and the round ends on the `svg` around them.
- **Asked**: a way to grow for `Bar`, stopped where less motion is asked, and a share for `BarRounded`'s width.

## Colour and contrast

### 13. The main button under the pointer, in light

- **Version**: 2026.21.0 · **Kind**: bug · **Checked**: in use, computed on Scia's themes
- **What happens**: `variant="primary"` picks black or white words for the colour at rest and keeps them under the pointer, where the ground is lighter. White words there are at 3.75:1, 3.82:1 and 4.47:1 in three of Scia's light themes; WCAG asks 4.5:1.
- **Where**: "Download", in Ice, Corallo and Brick, in that order (#759).
- **Meanwhile**: nothing.
- **Asked**: a ground under the pointer that moves away from the words, not toward them.

### 14. Windows' high contrast

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package; its effect not seen on Windows
- **What happens**: no style sheet of the package has a rule for `forced-colors`. There the system drops the grounds, and with them what tells a switch that is on, a bar's share and the toggle in use.
- **Where**: the switches of Settings, the bars and the filters (#759).
- **Meanwhile**: nothing.
- **Asked**: an edge, or the system's colours, for these under `forced-colors: active`.

## Documents and skills

### 15. The patterns teach values `Text` does not take

- **Version**: 2026.21.0 · **Kind**: docs · **Checked**: in the package
- **What happens**: `<Text weight="m">`, `<Text size="sm" color="muted">` or both stand in `patterns/settings-row.xml`, `settings-panel.xml`, `card-grid.xml`, `compose-layout-first.xml` and `components/stack/patterns.xml`. `Text` takes `size="s"` and `weight="semibold"`; `color` is any CSS colour, so that `"muted"` passes the types and does nothing, where `tone="muted"` is meant.
- **Where**: read while Settings was redrawn (#772).
- **Meanwhile**: the types are followed.
- **Asked**: the patterns mended, and their code checked when the package is built: the types catch `size` and `weight`, not `color`.

### 16. A row with its words at the left and its control at the right

- **Version**: 2026.21.0 · **Kind**: missing · **Checked**: in the package
- **What happens**: `Select` and `NumberField` draw their label above. For a row of settings the label is left out, and one of Scia's is tied to the control by hand.
- **Where**: every row of Settings (`features/settings/setting-row.tsx`).
- **Meanwhile**: Base UI's `Field.Root` drawn as a `Stack`.
- **Asked**: a side for the label, or the pattern written out with a `Select` and a `NumberField`, not a `Switch` alone.
