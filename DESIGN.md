---
name: Scia
description: A download manager with one window, one field and one list, and a page for the AllDebrid account.
colors:
  background: '#070707'
  surface: '#161616'
  surface-hover: '#1f1f1f'
  tonal: '#2a2a2a'
  foreground: '#fff9f5'
  muted-foreground: '#9c9c9c'
  accent: '#ff7f50'
  paused: '#767676'
  accent-foreground: '#111111'
  primary: '#ff7f50'
  primary-foreground: '#111111'
  destructive: '#ffb0c0'
  destructive-foreground: '#2b0712'
  border: '#3d3d3d'
  ring: '#ff7f50'
  background-light: '#f3f3f3'
  surface-light: '#fbfbfb'
  surface-hover-light: '#e8e8e8'
  tonal-light: '#e0e0e0'
  foreground-light: '#473729'
  muted-foreground-light: '#5c5c5c'
  accent-light: '#c94a14'
  paused-light: '#585858'
  accent-foreground-light: '#ffffff'
  primary-light: '#ff7f50'
  primary-foreground-light: '#111111'
  destructive-light: '#a3123f'
  destructive-foreground-light: '#ffffff'
  border-light: '#c4c4c4'
  ring-light: '#c94a14'
typography:
  code:
    fontFamily: 'ui-monospace, monospace'
    fontSize: '1.375rem'
    fontWeight: 600
    letterSpacing: '0.1em'
  title:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '1.6875rem'
    fontWeight: 500
  row-name:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 500
  body:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 400
  label:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 500
  label-strong:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 600
  small:
    fontFamily: 'Oxanium Variable, Geist Variable, system-ui, sans-serif'
    fontSize: '0.75rem'
    fontWeight: 400
rounded:
  box: '6px'
  md: '6px'
  lg: '8px'
  xl: '12px'
  2xl: '16px'
  full: '9999px'
components:
  button-primary:
    backgroundColor: '{colors.accent}'
    textColor: '{colors.accent-foreground}'
    typography: '{typography.label}'
    rounded: '{rounded.xl}'
    height: '32px'
    padding: '0 8px'
  button-text:
    backgroundColor: '{colors.tonal}'
    textColor: '{colors.foreground}'
    typography: '{typography.label}'
    rounded: '{rounded.xl}'
    height: '32px'
    padding: '0 8px'
  button-text-hover:
    backgroundColor: '{colors.border}'
  button-destructive:
    textColor: '{colors.destructive}'
    typography: '{typography.label}'
    rounded: '{rounded.xl}'
    height: '32px'
    padding: '0 8px'
  button-icon:
    textColor: '{colors.foreground}'
    rounded: '{rounded.xl}'
    size: '32px'
  add-field:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.foreground}'
    rounded: '18px'
    height: '40px'
  row-card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.foreground}'
    rounded: '18px'
    padding: '16px'
  row-card-hover:
    backgroundColor: '{colors.surface-hover}'
  row-card-selected:
    backgroundColor: '{colors.surface-hover}'
  row-tile:
    backgroundColor: '{colors.tonal}'
    textColor: '{colors.muted-foreground}'
    rounded: '{rounded.xl}'
    size: '36px'
  segment-bar:
    backgroundColor: '{colors.tonal}'
    rounded: '{rounded.full}'
    height: '4px'
---

# Design System: Scia

A record of the interface as it is, for the design skill Impeccable. The rules are in [`apps/renderer/CLAUDE.md`](apps/renderer/CLAUDE.md), which wins over this file, and the colours in [`apps/renderer/src/themes.css`](apps/renderer/src/themes.css). The colours above are the default theme's, Corallo: the dark variant, then the light one under names ending in `-light`. A spec (`apps/desktop/src/theme-colours.test.ts`) holds them to the stylesheet.

## Overview

**Creative North Star: "Minimal is the product"**

One field, one list, and one other page, of the AllDebrid account, for who connected one. The window is often small and in a corner, so a row says its state in one line and one bar, and everything else keeps out of the way.

**Key Characteristics:**

- Two levels told apart by tone, with no shadow and no decorative line.
- One accent, for progress, the primary action and the site's chip that is on.
- The segment bar: each connection drawn where it is in the file.

## Colors

The default theme is Corallo, the owner's own: coral on near-black, or on light grey. There are ten themes, each a whole set of the same fifteen tokens in a dark and a light variant. The person chooses the theme and the system the variant. Where each colour comes from, and its contrast: [`docs/design/themes.md`](docs/design/themes.md).

### Primary

- **Accent** (`accent`, text on it `accent-foreground`): progress, the primary action, a switch that is on, a ticked box, the site's chip that is on, selected text.
- **Primary** (`primary`, text on it `primary-foreground`): the main button of the browser extension. It is the accent in every theme but light Corallo, whose coral is seen as a button and not as a bar. In the app ViraUI fills the primary action with the accent (#759).

### Neutral

- **Background** (`background`): the page.
- **Surface** (`surface`; a card selected or under the pointer, `surface-hover`, lighter than it on dark, darker than it and than the page on light): a row's card, the add field, the sheet of Settings, a menu. A card of Settings is `surface-hover`.
- **Tonal** (`tonal`): a bar's track, a row's tile.
- **Text** (`foreground`, `muted-foreground`): the name, and what is said of it.
- A field's boundary is ViraUI's `--global-contrast`. `border` is given to ViraUI; no line of the page wears it.
- **Ring** (`ring`): the focus outline.

### States

- **Destructive** (`destructive`, text on it `destructive-foreground`): a failure, and the words of a question whose answer throws bytes away, on ViraUI's wash of it.
- **Paused** (`paused`): a paused bar.
- A ready or a queued bar is `muted-foreground`.

**The Token Rule.** A component names a token, never a raw colour, a theme or a variant. Lint refuses a raw colour.

## Typography

**Font:** the person's choice in Settings, apart from the theme (#723): Oxanium Variable, the default, with Geist Variable for the alphabets it lacks; the system's; Inter Variable; IBM Plex Sans Variable. All but the system's are shipped with the app, over the system's sans. The one list is `--letters`, in `apps/renderer/src/fonts.css`. The system's monospace is used once.

### Hierarchy

- **Title** (500, 27px): the heading of Settings and of the AllDebrid page, ViraUI's own.
- **Heading** (500, 18px): the heading of a section of Settings, ViraUI's own.
- **Row name** (500, 14px): the name of a download.
- **Body** (400, 14px): a row's line, the text of the add field, hints, notices.
- **Label** (500, 14px; 600 on the name of a setting and, muted, on the heading of a group of the AllDebrid page): buttons, filters, settings. A menu's value and a number are 14px, 400.
- **Small** (400, 12px): the version.
- **Code** (monospace, 600, 22px, tracking 0.1em): the code that connects a service.

**The Tabular Rule.** Digits have one width, everywhere: ViraUI's reset asks it of the page. Numbers go through `apps/renderer/src/lib/format.ts`.

## Layout

- The window opens at 1040 by 720 and is never smaller than 640 by 420. There is no breakpoint of the window: every part answers to its own width. A line of controls wraps or keeps its icons alone, a folder's row, and one whose sentence wraps, puts its actions under its words, and the title bar puts the limit under the speed, then cuts the version, then gives up the limit and at last the version, or beside an update the speed. While everything is paused it says "Paused" before the speed, with an icon in the accent: there the speed leaves first, then the word beside the icon.
- One column, at most 768px wide and centred, with 24px at its sides. The field and the filters stay; the list scrolls under them, the scroll bar in the margin beside it, so that the rows stay as wide as the field. A press on a scroll bar's track goes to that point, as ViraUI's does. The list keeps 96px clear of the notices: with the page enlarged, or a tall notice in the smallest window, the field and the filters scroll away.
- The AllDebrid page takes the list's place under the field, in the same column, and gives it back as it was.
- Spacing is ViraUI's scale, 2, 4, 8, 16, 24 and 32px: 8px between cards, and between a tile, its text and the bar; 16px inside a card, between the field and the filters, and between a row of Settings and the line that parts it from the next; 32px between its sections.

## Elevation & Depth

No shadows, but for ViraUI's own under what opens above the page. Depth is tone: `background`, `surface` on it, `tonal` on both. Settings opens on ViraUI's own sheet, `surface`, its cards on it, over the page, which ViraUI scales down a little, dims and blurs, the ground of the window's own buttons with it; a notice is ViraUI's own, and a menu and the update's question are `surface` with an edge. What opens above the page is opaque.

## Shapes

The bigger the thing, the rounder, and the same in every theme (#606): 6px for a check box, 12px for a button, a switch and a tile, 18px for a card, a number, a menu and a field, 36px for Settings and the update's question. They are arcs of a circle, larger than ViraUI's own, which are superellipses of 4, 8, 12 and 24px. Bars and the chips of the sites are fully round. The icons are lucide's, but the chips', which Scia draws on lucide's grid and with its stroke.

## Components

### Buttons

- **Primary**: ViraUI's `primary`, filled with the accent, for the one action a question leads to, a key or a code included. So is a folder's filled, 32px tall.
- **The field's "Download"**: ViraUI's `SplitButton`, 32px tall as ViraUI asks of a button in a field (#772), its opener beside the word.
- **Text**: ViraUI's `secondary`, `foreground` thinned over what is under it, a little more of it under the pointer.
- **Quiet**: a text button without its ground, for the way back and beside the filters: ViraUI's `flat`.
- **Icon**: 32px with a 14px icon, no ground until the pointer is on it, always with a label and a tooltip.
- **Asking**: an icon or a text button that turns, in place, into the word of what it is about to do. It is `destructive` when bytes would be lost.
- **Waiting**: a button pressed whose answer is not there yet shows ViraUI's spinner (`loading`) in place of its word, as wide as before, once the wait has lasted 200 ms. The others that wait with it only do nothing.
- Every one has the focus outline (2px, 2px off, `ring`). A button that does nothing for now is in `muted-foreground`, on ViraUI's own grey if it has a ground.

### The add field

ViraUI's `Textfield`, 40px tall: a link icon, the text, the primary action inside it. The focus outline is around the whole of it. A refusal is said under it in `destructive`, which its boundary takes too.

### Filters

Three text buttons with their counts, 4px apart, the one in use on ViraUI's `secondary`. A count is in `muted-foreground`, and in the text's colour on the one in use. While rows are selected the selection's bar takes their place. Beside them "Start all", "Select N failed" and "Clear completed", when there is what they act on, have an icon and no ground, and are their icons alone where the column is narrower than its full width, and while the search is open or a kind is chosen. At the end of the line "Pause all", or "Resume all" in its place, has their look, is its icon alone also while two of them are there, as all of them are while "Select N failed" and "Clear completed" are, and leaves while rows are selected. Under a search or a kind they act on what it keeps, and say "Start matching", "Pause matching", "Resume matching" and "Clear matching"; under a site alone they name it, "Pause Reddit", and "Clear" is its icon at every width. After it, whatever is selected, stand a menu of kinds, an icon at rest and a text button with its word once a kind is chosen, and the search: an icon that opens into ViraUI's `Textfield`. The filters wrap when their counts do not fit, as in the smallest window with the page enlarged.

### The chips of the sites

Under the filters, with two sites or more in the list: a pill for each, 32px tall, with its icon, its name and its count, the most rows first and "Other" last. One that is off has no ground, and its count is in `muted-foreground`; the one that is on wears the accent. They stay on one line, which scrolls to its sides, fades where there is more and has a thin bar under it. They come and go with the list's sites, and the list moves with them.

### A row

A card with a 36px tile of the file's kind, the name, one line of state, its actions as icon buttons, and the segment bar under them until it is completed. The tile is the row's check box. A link of several files is one card that opens onto a row for each.

### The segment bar (signature)

4px tall on a `tonal` track, drawn with `Bar` of `@viraui/charts` (`features/downloads/stretches.tsx`), a folder's too. Each connection fills its own stretch, in the colour of the download's state. When the size is unknown it is ViraUI's `LinearProgress`: one stretch moves along the track, and a paused one is an empty track. In forced colours Scia's own bar has an edge.

### Settings

A sheet from the bottom of the window, 512px wide, that stops 8px below the title bar and scrolls past that. One column of three sections, each a heading and the card that holds its rows, ViraUI's `Separator` between them; the title, the headings and the cards share one edge (#772): Downloads (the folder, the two numbers, the speed limit, the clipboard), Integrations (the services), App (the theme, the font, what closing the window does, the betas and, where Scia updates itself, the check for updates). A fourth, Your accounts, stands after Integrations only while Scia holds the session of a site: a line on what that is under its heading, then each site by name with "Forget". Scia's version, "Report a problem" and "Support Scia" close it, outside the cards. Each setting is a row: its name and what it does on the left, its control on the right — a number typed or moved by one, a menu, a switch, or "Change…" beside the folder.

### Notices

ViraUI's `Toast`, at the bottom of the window and in its middle, 384px wide or as wide as the window leaves: what went wrong and a "Dismiss" button. The newest lies in front of the others, which show their edge, and the pointer or the focus on them spreads them out. That the engine does not answer is no notice: a card under the field, with a spinner beside its words, for as long as it is true.

### Motion

Every time is one of ViraUI's `--duration-*`. A row arrives in 200ms (`--duration-fast`, `--easing-entrance`, 4px up), and a stretch grows in 300ms (`--duration-normal`, linear, as the bytes come). `prefers-reduced-motion` turns all of it off: a bar without a measure, which moves otherwise, is an empty track then.

## Do's and Don'ts

### Do:

- **Do** use a ViraUI component before writing anything (`CLAUDE.md`, "Nothing in the interface is made by hand").
- **Do** add a new token, or a new pairing of two, to the contrast spec: 4.5:1 for text, 3:1 for a bar, an icon or the focus outline.
- **Do** keep the segment bar.
- **Do** leave out what ViraUI does not offer, and ask its author for it (#759).

### Don't:

- **Don't** add a shadow, but for what opens above the page, a gradient, a decorative line or a second accent.
- **Don't** replace a focus outline with a shadow, or remove it.
- **Don't** add motion that says nothing.
- **Don't** use an icon that is not lucide's, but the sites' own drawn by Scia, never a site's logo, or an emoji.
