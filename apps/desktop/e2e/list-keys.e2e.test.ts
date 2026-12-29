import { randomBytes } from 'node:crypto';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { ALBUM, albumOf, FILES } from './album.ts';
import { allCompleted, drawnCompleted, paste, type Run, until, useRun } from './scia.ts';
import { viewportOf } from './under-notices.ts';

const MIB = 1024 * 1024;
// Past the field, the add bar's button, the filters and "Clear completed": far more than the page
// has before the list.
const MOST_TABS = 20;

// Where the focus is, read as the page holds it.
interface Focused {
  // The element holding the focus is a row itself, not one of its controls.
  readonly onRow: boolean;
  // The key of the row the focus is in, and the name that row shows.
  readonly row: string | null;
  readonly name: string | null;
  // The focused element's own name: a control's label.
  readonly label: string | null;
  readonly inList: boolean;
}

async function focusedOf(page: Page): Promise<Focused> {
  return page.evaluate(() => {
    const element = document.activeElement;
    const list = document.querySelector('[role="treegrid"][aria-label="Downloads"]');
    const row = element?.closest<HTMLElement>('[role="row"]') ?? null;
    const nameId = row?.getAttribute('aria-labelledby')?.split(' ')[0];
    return {
      onRow: row !== null && element === row,
      row: row?.dataset.row ?? null,
      name: nameId === undefined ? null : (document.getElementById(nameId)?.textContent ?? null),
      label: element?.getAttribute('aria-label') ?? element?.tagName ?? null,
      inList: list !== null && element !== null && list.contains(element),
    };
  });
}

// Waits for the focus to be where `wanted` says, and says where it is when it never gets there.
async function focusComesTo(page: Page, wanted: Partial<Focused>, what: string): Promise<void> {
  const matches = (focused: Focused) =>
    Object.entries(wanted).every(([key, value]) => focused[key as keyof Focused] === value);
  await until(async () => matches(await focusedOf(page))).catch(async () => {
    throw new Error(
      `${what}: wanted ${JSON.stringify(wanted)}, the focus is on ${JSON.stringify(await focusedOf(page))}`,
    );
  });
}

const rowsOf = (page: Page) => page.getByRole('treegrid', { name: 'Downloads' }).getByRole('row');

const keysOf = (page: Page) =>
  rowsOf(page).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.row ?? ''));

// From the add bar's field, Tab until the focus is on a row of the list, as a person walks in.
// Says how many presses it took, and every place the focus was on the way.
async function tabIntoList(page: Page): Promise<{ tabs: number; seen: Focused[] }> {
  await page.getByRole('textbox', { name: 'Links to download' }).focus();
  const seen: Focused[] = [];
  for (let tabs = 1; tabs <= MOST_TABS; tabs += 1) {
    await page.keyboard.press('Tab');
    const focused = await focusedOf(page);
    seen.push(focused);
    if (focused.onRow) return { tabs, seen };
  }
  throw new Error(`No row after ${String(MOST_TABS)} Tabs: ${JSON.stringify(seen)}`);
}

// The focused element's box, with the 4 px its outline reaches beyond it (2 px wide, 2 px away),
// against what the area that scrolls it shows of itself: an outline it clips is not whole.
async function outlineOfFocus(page: Page): Promise<{ scrollTop: number; inside: boolean } | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    let area = element?.parentElement ?? null;
    while (area !== null && !['auto', 'scroll'].includes(getComputedStyle(area).overflowY)) {
      area = area.parentElement;
    }
    if (element === null || area === null) return null;
    const box = element.getBoundingClientRect();
    const shown = area.getBoundingClientRect();
    const reach = 4;
    return {
      scrollTop: area.scrollTop,
      inside:
        box.left - reach >= shown.left &&
        box.top - reach >= shown.top &&
        box.right + reach <= shown.left + area.clientWidth &&
        box.bottom + reach <= shown.top + area.clientHeight,
    };
  });
}

// Twelve completed downloads, every one drawn completed: rows that still change under the keys
// would move them.
async function twelveCompleted(run: Run): Promise<Page> {
  const profile = await run.profile();
  const host = run.keep(await startRangeServer({ body: randomBytes(64 * 1024) }));
  const { page } = await run.launch(profile);
  await paste(page, ...Array.from({ length: 12 }, (_, n) => `${host.url}?copy=${String(n)}`));
  await until(() => allCompleted(page));
  await until(async () => (await drawnCompleted(page)) === 12);
  return page;
}

describe('the real app, its list of downloads walked with the keyboard (#442)', () => {
  const run = useRun();

  it('is one Tab stop: Tab lands on its first row, and the next Tab leaves the list', async () => {
    const page = await twelveCompleted(run);
    const [first] = await keysOf(page);

    const { tabs, seen } = await tabIntoList(page);
    const landed = seen.at(-1);
    const outline = await outlineOfFocus(page);
    await page.keyboard.press('Tab');
    const after = await focusedOf(page);

    expect(landed?.row, `Reached in ${String(tabs)} Tabs: ${JSON.stringify(seen)}`).toBe(first);
    expect(
      after.inList,
      `One Tab past the row reached in ${String(tabs)} Tabs, the focus is on ${JSON.stringify(after)}`,
    ).toBe(false);
    expect(outline).toEqual({ scrollTop: 0, inside: true });
  });

  it('says every row to a screen reader, those far out of sight too (#560)', async () => {
    const page = await twelveCompleted(run);
    await viewportOf(page, 640, 320);

    const protocol = await page.context().newCDPSession(page);
    const { nodes } = await protocol.send('Accessibility.getFullAXTree');
    const named = nodes.filter(({ role, name }) => role?.value === 'row' && Boolean(name?.value));
    expect(named).toHaveLength(12);
  });

  it("walks the rows with ↓ and a row's controls with →, and hands the focus to the row in its place when the row leaves under it", async () => {
    const page = await twelveCompleted(run);
    const keys = await keysOf(page);
    const [, , , fourth = '', fifth = ''] = keys;
    expect(keys).toHaveLength(12);
    await tabIntoList(page);

    for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowDown');
    await focusComesTo(page, { onRow: true, row: fourth }, 'Three ↓ from the first row');
    // A completed row's controls: Open, "Show in folder", "Move to trash", and its ×.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await focusComesTo(page, { row: fourth, label: 'Show in folder' }, 'Two → from the row');
    await page.keyboard.press('ArrowRight');
    await focusComesTo(page, { row: fourth, label: 'Move to trash' }, 'One → more, to the trash');
    await page.keyboard.press('ArrowRight');
    await focusComesTo(page, { row: fourth, label: 'Remove from list' }, 'One → more');
    // A completed row is taken off the list at the first press: nothing to ask.
    await page.keyboard.press('Enter');

    await until(async () => !(await keysOf(page)).includes(fourth));
    await focusComesTo(page, { onRow: true, row: fifth }, 'The fourth row removed by its ×');
  });

  it('goes a page of rows down at Page Down and back at Page Up, the row reached whole in sight', async () => {
    const page = await twelveCompleted(run);
    await viewportOf(page, 640, 420);
    const keys = await keysOf(page);
    await tabIntoList(page);
    const reached: { at: number; inside: boolean | undefined }[] = [];

    for (const key of ['PageDown', 'PageDown', 'PageUp', 'PageUp']) {
      await page.keyboard.press(key);
      const { row } = await focusedOf(page);
      const outline = await outlineOfFocus(page);
      reached.push({ at: keys.indexOf(row ?? ''), inside: outline?.inside });
    }

    const page1 = reached[0]?.at ?? 0;
    expect(page1, JSON.stringify(reached)).toBeGreaterThan(1);
    expect(reached).toEqual([page1, 2 * page1, page1, 0].map((at) => ({ at, inside: true })));
  });

  it('opens a group with →, enters its controls with → again, reaches its files with ↓, and goes back and closes it with ←', async () => {
    const profile = await run.profile();
    const { site, link } = await albumOf(run, { bytes: 2 * MIB, held: true });
    const { page } = await run.launch(profile, { args: [`--bunkr=${site.url}`] });
    await paste(page, link);
    const group = rowsOf(page)
      .filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
      .filter({ has: page.getByText(ALBUM, { exact: true }) });
    await group.waitFor();
    const groupKey = await group.getAttribute('data-row');
    const files = page.getByRole('rowgroup', { name: `Files of ${ALBUM}` }).getByRole('row');
    await tabIntoList(page);
    await focusComesTo(page, { onRow: true, row: groupKey }, 'Tab into a list of one group');

    await page.keyboard.press('ArrowRight');
    await until(async () => (await group.getAttribute('aria-expanded')) === 'true');
    await until(async () => (await files.count()) === FILES.length);
    await focusComesTo(page, { onRow: true, row: groupKey }, 'The group opened by →');
    await page.keyboard.press('ArrowRight');
    await focusComesTo(page, { row: groupKey, label: 'Files' }, 'One → into the open group');
    await page.keyboard.press('ArrowDown');
    const firstFile = await files.first().getAttribute('data-row');
    await focusComesTo(page, { onRow: true, row: firstFile }, '↓ from "Files"');
    await page.keyboard.press('ArrowLeft');
    await focusComesTo(page, { onRow: true, row: groupKey }, '← from its first file');
    await page.keyboard.press('ArrowLeft');

    await until(async () => (await group.getAttribute('aria-expanded')) === 'false');
    await until(async () => (await files.count()) === 0);
    await focusComesTo(page, { onRow: true, row: groupKey }, 'The group closed by ←');
  });
});
