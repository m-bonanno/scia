import { ColourScheme, DEFAULT_THEME, Theme, WINDOW_COLOURS } from '@scia/contracts/theme';
import type { ElectronApplication, Locator, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { atRest, choose, type Scia, tokenOf, until, useRun, windowOf } from './scia.ts';
import { scrollToEnd } from './under-notices.ts';

// The variant Electron would take from the system, set as the system would set it: the page's
// `prefers-color-scheme` and main's `nativeTheme` both follow it.
async function systemAsks(app: ElectronApplication, scheme: ColourScheme): Promise<void> {
  await app.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source;
  }, scheme);
}

const pageWears = (page: Page) =>
  page.evaluate(() =>
    matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  ) as Promise<ColourScheme>;

interface Overlay {
  readonly color: string;
  readonly symbolColor: string;
}

// Electron gives no way to read the colours of the window's own buttons back: what main last
// asked of the system is recorded on its way there, and still handed on.
async function recordOverlay(app: ElectronApplication): Promise<() => Promise<Overlay | null>> {
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) throw new Error('No window to record.');
    const paint = window.setTitleBarOverlay.bind(window);
    window.setTitleBarOverlay = (overlay) => {
      Object.assign(globalThis, { sciaOverlay: overlay });
      paint(overlay);
    };
  });
  return () =>
    app.evaluate<Overlay | null>(
      () => (globalThis as { sciaOverlay?: Overlay }).sciaOverlay ?? null,
    );
}

// The window's background, and its buttons — focused or not, their symbol is one of the two.
async function windowIn(
  app: ElectronApplication,
  overlay: () => Promise<Overlay | null>,
  theme: Theme,
  scheme: ColourScheme,
): Promise<boolean> {
  const colours = WINDOW_COLOURS[theme][scheme];
  const background = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.getBackgroundColor(),
  );
  const buttons = await overlay();
  return (
    background?.toLowerCase() === colours.background &&
    // The page itself is their ground: the theme's tone with no opacity.
    buttons?.color === `${colours.background}00` &&
    [colours.foreground, colours.inactiveForeground].includes(buttons.symbolColor)
  );
}

// Reads the pixels of a stretch of the page as drawn: the page decodes its own capture.
async function pixelsOf(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<number[][]> {
  const shot = await page.screenshot({ clip, scale: 'css' });
  return page.evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('No canvas.');
    context.drawImage(image, 0, 0);
    const data = [...context.getImageData(0, 0, image.width, image.height).data];
    return Array.from({ length: image.width * image.height }, (_, n) =>
      data.slice(n * 4, n * 4 + 3),
    );
  }, shot.toString('base64'));
}

const near = (one: number[], other: number[]) =>
  one.every((channel, n) => Math.abs(channel - (other[n] ?? -1)) <= 2);

describe('the real app, in the colours of the system', () => {
  const run = useRun();

  // The window's own buttons are main's, painted in the variant main reads; the page is painted
  // in the one Chromium gives it. Dark buttons stood on a light page when the two disagreed (#155).
  it.each(Object.values(ColourScheme))(
    'wears the %s variant in the page and in the window, its buttons included',
    async (scheme) => {
      const scia = await run.launch(await run.profile());
      const overlay = await recordOverlay(scia.app);
      const other = scheme === ColourScheme.Dark ? ColourScheme.Light : ColourScheme.Dark;
      await systemAsks(scia.app, other);
      await until(async () => (await pageWears(scia.page)) === other);

      await systemAsks(scia.app, scheme);

      await until(async () => (await pageWears(scia.page)) === scheme);
      await until(() => windowIn(scia.app, overlay, DEFAULT_THEME, scheme));
    },
  );

  it.each(Object.values(ColourScheme))(
    "fills the field's button with the theme's own colour once there is something to send, %s (#558)",
    async (scheme) => {
      const { app, page } = await run.launch(await run.profile());
      await systemAsks(app, scheme);
      await until(async () => (await pageWears(page)) === scheme);
      const primary = await tokenOf(page, '--primary');
      const download = page.getByRole('button', { name: 'Download', exact: true });
      const ground = () => download.evaluate((button) => getComputedStyle(button).backgroundColor);
      expect(await ground()).not.toBe(primary);

      await page.getByRole('textbox', { name: 'Links to download' }).fill('https://example.com/a');

      await until(async () => (await ground()) === primary);
      await download.hover();
      await until(async () => (await ground()) !== primary);
    },
  );

  it('follows the theme chosen in Settings in the variant of the system', async () => {
    const scia = await run.launch(await run.profile());
    const overlay = await recordOverlay(scia.app);
    await systemAsks(scia.app, ColourScheme.Light);
    await scia.page.getByRole('button', { name: 'Settings' }).click();

    await choose(scia.page, 'Theme', 'Ice');

    await until(() => windowIn(scia.app, overlay, Theme.Ice, ColourScheme.Light));
    await until(async () => (await pageWears(scia.page)) === ColourScheme.Light);
  });

  // No capture of the page holds the window's own buttons, which the system lays over it.
  const grounds = (app: ElectronApplication) =>
    app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
      const window = BrowserWindow.getAllWindows()[0];
      if (window === undefined) throw new Error('No window to look at.');
      const { width, height } = window.getBounds();
      const sources = await desktopCapturer.getSources({
        types: ['window'],
        thumbnailSize: { width, height },
      });
      const image = sources.find(({ id }) => id === window.getMediaSourceId())?.thumbnail;
      if (image === undefined) throw new Error('The system gave no picture of the window.');
      const wide = image.getSize().width;
      const pixels = image.toBitmap();
      const at = (x: number, y: number) => {
        const from = (y * wide + x) * 4;
        return [...pixels.subarray(from, from + 3)];
      };
      // Above the symbol of the button that maximises, and the page under that button.
      return { buttons: at(wide - 69, 8), page: at(wide - 69, 60) };
    });

  it("dims the ground of the window's own buttons with the page while Settings is open (#569)", async () => {
    const { app, page } = await run.launch(await run.profile());
    await systemAsks(app, ColourScheme.Light);
    await until(async () => (await pageWears(page)) === ColourScheme.Light);
    const { page: lit } = await grounds(app);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('dialog', { name: 'Settings' }).waitFor();
    await atRest(page);

    const { buttons, page: ground } = await grounds(app);
    expect(near(ground, lit), `${String(ground)} was ${String(lit)}`).toBe(false);
    expect(near(buttons, ground), `${String(buttons)} on ${String(ground)}`).toBe(true);
  });

  // 8 px and no arrow buttons (#154), also where ViraUI leaves the scroll bar to the system, as in a
  // menu too tall for the window: Chromium draws the system's, arrows included, wherever the
  // page's own is not taken.
  it('draws its own thin scrollbar where ViraUI draws none', async () => {
    const scia = await run.launch(await run.profile());

    const width = await scia.page.evaluate(() => {
      const area = document.createElement('div');
      area.style.cssText =
        'position:absolute;top:0;left:0;width:100px;height:100px;overflow:scroll';
      document.body.append(area);
      const gutter = area.offsetWidth - area.clientWidth;
      area.remove();
      return gutter;
    });

    expect(width).toBe(8);
  });

  describe('Settings, in the window at its smallest', () => {
    // As tall as the title bar, where Windows draws the window's own buttons and a press moves the
    // window.
    const TITLE_BAR = 40;
    async function smallSettings(): Promise<Scia & { readonly sheet: Locator }> {
      const scia = await run.launch(await run.profile());
      const { page } = scia;
      await windowOf(scia, 640, 420);
      await page.getByRole('button', { name: 'Settings' }).click();
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      // Its rows and its services drawn, and at rest: before them it is short.
      await sheet.getByRole('region', { name: 'Integrations' }).getByText('AllDebrid').waitFor();
      await sheet.getByRole('switch', { name: 'Beta versions' }).waitFor();
      await atRest(page);
      return { ...scia, sheet };
    }
    const topOf = async (thing: Locator) => (await thing.boundingBox())?.y ?? -1;

    it('stays below the title bar, its menus too, the way up and the way down', async () => {
      const { page, sheet } = await smallSettings();
      expect(await topOf(sheet)).toBeGreaterThanOrEqual(TITLE_BAR);

      for (const menu of ['Speed limit', 'Theme', 'Font']) {
        await page.getByRole('combobox', { name: menu }).click();
        const options = page.getByRole('option');
        await options.first().waitFor();
        await atRest(page);
        expect(await topOf(page.getByRole('listbox')), menu).toBeGreaterThanOrEqual(TITLE_BAR);
        // Escape closes the menu alone.
        await page.keyboard.press('Escape');
        await options.first().waitFor({ state: 'hidden' });
        expect(await sheet.isVisible()).toBe(true);
      }
    });

    // Where the room above a control is a little more than the room below it, a menu made shorter on
    // one side alone went from one to the other at every frame.
    it('keeps an open menu on one side of its control, wherever the control is', async () => {
      const { page } = await smallSettings();
      // High enough in the sheet to be scrolled to each place, and its list taller than either side.
      const limit = page.getByRole('combobox', { name: 'Speed limit' });
      for (const top of [215, 208, 201, 194]) {
        await limit.evaluate((control, y) => {
          let area = control.parentElement;
          while (area !== null && getComputedStyle(area).overflowY !== 'scroll') {
            area = area.parentElement;
          }
          if (area !== null) area.scrollTop += control.getBoundingClientRect().top - y;
        }, top);
        expect(await topOf(limit)).toBeCloseTo(top, 0);
        await limit.click();
        const list = page.getByRole('listbox');
        await list.waitFor();
        await atRest(page);
        const tops = await list.evaluate(async (element) => {
          const seen = new Set<number>();
          for (let frame = 0; frame < 12; frame += 1) {
            await new Promise(requestAnimationFrame);
            seen.add(element.getBoundingClientRect().top);
          }
          return [...seen];
        });
        expect(tops, `Its control at ${String(top)}`).toHaveLength(1);
        await page.keyboard.press('Escape');
        await list.waitFor({ state: 'hidden' });
      }
    });

    it('scrolls at Page Down as soon as it is open, and closes by Escape or its button alone', async () => {
      const { page, sheet } = await smallSettings();
      const first = sheet.getByText('Simultaneous downloads', { exact: true });
      const before = await topOf(first);

      await page.keyboard.press('PageDown');
      await until(async () => (await topOf(first)) < before);

      // On the veil, from where Shift+Tab reaches nothing of the page behind.
      await page.mouse.click(20, 300);
      await page.keyboard.press('Shift+Tab');
      expect(
        await page.evaluate(
          () =>
            document.activeElement === document.body ||
            document.activeElement?.closest('[role="dialog"]') !== null,
        ),
      ).toBe(true);
      // And a drag down of the sheet's own title.
      await sheet.getByRole('heading', { name: 'Settings' }).hover();
      await page.mouse.down();
      await page.mouse.move(200, 400, { steps: 8 });
      await page.mouse.up();
      await atRest(page);
      expect(await sheet.isVisible()).toBe(true);

      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'hidden' });
      const settings = page.getByRole('button', { name: 'Settings' });
      await until(() => settings.evaluate((button) => button === document.activeElement));
    });

    // The area cuts what is drawn past its edge, and an outline is 4 px out of its control.
    it('shows the whole outline of every control the keys reach', async () => {
      const { page } = await smallSettings();
      const seen: string[] = [];
      // More presses than Settings has stops: the keys go round, and reach the last of them.
      for (const key of ['Tab', 'Shift+Tab']) {
        for (let press = 0; press < 20; press += 1) {
          await page.keyboard.press(key);
          const room = await page.evaluate(() => {
            const on = document.activeElement;
            const area = on?.closest('[data-scrollbar]')?.firstElementChild;
            if (on === null || area === null || area === undefined) return null;
            const [control, edge] = [on.getBoundingClientRect(), area.getBoundingClientRect()];
            return {
              name: on.getAttribute('role') ?? on.textContent,
              least: Math.min(control.top - edge.top, edge.bottom - control.bottom),
            };
          });
          if (room !== null) seen.push(`${room.least < 4 ? 'cut' : 'whole'}: ${room.name}`);
        }
      }

      expect(seen.length).toBeGreaterThan(10);
      expect(seen.join()).toContain('Support Scia');
      expect(seen.filter((control) => control.startsWith('cut'))).toEqual([]);
    });

    // The sheet's corner is round, and its thumb runs along the edge beside it. In light: in dark
    // the sheet and the dimmed page behind it are almost one colour.
    it('keeps its scroll thumb inside the corner at the end', async () => {
      const { app, page, sheet } = await smallSettings();
      await systemAsks(app, ColourScheme.Light);
      await until(async () => (await pageWears(page)) === ColourScheme.Light);
      await atRest(page);
      await scrollToEnd(sheet.getByText(/^Scia \d/));
      const thumb = await sheet
        .locator('[data-scrollbar] > [data-orientation="vertical"] > *')
        .boundingBox();
      if (thumb === null) throw new Error('No thumb is drawn.');

      const beside = Math.round(thumb.x + thumb.width);
      const [ground, edge] = await Promise.all(
        [thumb.y + thumb.height / 2, thumb.y + thumb.height - 3].map(
          async (y) =>
            (await pixelsOf(page, { x: beside, y: Math.round(y), width: 1, height: 1 }))[0] ?? [],
        ),
      );

      expect(near(edge ?? [], ground ?? []), `${String(edge)} beside ${String(ground)}`).toBe(true);
    });
  });
});

describe('the window of the real app', () => {
  const run = useRun();

  // Past ten Node warns of a leak at every start, and a real one would hide behind that line.
  it('listens for its closing once, however many requests the bridge has (#694)', async () => {
    const { app } = await run.launch(await run.profile());

    const listeners = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.listenerCount('closed'),
    );

    expect(listeners).toBeLessThan(10);
  });
});
