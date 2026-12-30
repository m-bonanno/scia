import { ColourScheme, DEFAULT_THEME, Theme, WINDOW_COLOURS } from '@scia/contracts/theme';
import type { ElectronApplication, Locator, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { atRest, choose, type Scia, tokenOf, until, useRun, windowOf } from './scia.ts';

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

const addressOf = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getURL() ?? '');

// Asked of main: a driver's own page ends with the process that drew it.
const showsTheField = (app: ElectronApplication) =>
  app.evaluate(async ({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents;
    if (!contents?.getURL().startsWith('http')) return false;
    const drawn: unknown = await contents
      .executeJavaScript('document.querySelector("[aria-label=\\"Links to download\\"]") !== null')
      .catch(() => false);
    return drawn === true;
  });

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
    "fills the field's button with the theme's accent once there is something to send, %s (#558)",
    async (scheme) => {
      const { app, page } = await run.launch(await run.profile());
      await systemAsks(app, scheme);
      await until(async () => (await pageWears(page)) === scheme);
      const accent = await tokenOf(page, '--accent');
      const download = page.getByRole('button', { name: 'Download', exact: true });
      const ground = () => download.evaluate((button) => getComputedStyle(button).backgroundColor);
      expect(await ground()).not.toBe(accent);

      await page.getByRole('textbox', { name: 'Links to download' }).fill('https://example.com/a');

      await until(async () => (await ground()) === accent);
      await download.hover();
      await until(async () => (await ground()) !== accent);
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

    // By the keyboard the sheet once scrolled as its menu opened, and left it out of the window.
    it.each(['mouse', 'keyboard'])(
      'stays below the title bar, its menus by the %s too',
      async (by) => {
        const { page, sheet } = await smallSettings();
        expect(await topOf(sheet)).toBeGreaterThanOrEqual(TITLE_BAR);

        for (const menu of ['Speed limit', 'Theme', 'Font']) {
          const control = page.getByRole('combobox', { name: menu });
          await control.focus();
          const before = await topOf(control);
          await (by === 'mouse' ? control.click() : page.keyboard.press('Enter'));
          const options = page.getByRole('option');
          await options.first().waitFor();
          await atRest(page);
          expect(await topOf(control), `${menu}, where it was`).toBeCloseTo(before, 0);
          const list = await page.getByRole('listbox').boundingBox();
          expect(list?.y, menu).toBeGreaterThanOrEqual(TITLE_BAR);
          expect((list?.y ?? 0) + (list?.height ?? 0), menu).toBeLessThanOrEqual(420);
          expect(list?.height, `${menu}, with room for its options`).toBeGreaterThan(100);
          // Escape closes the menu alone.
          await page.keyboard.press('Escape');
          await options.first().waitFor({ state: 'hidden' });
          expect(await sheet.isVisible()).toBe(true);
        }
      },
    );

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
  });
});

describe('the window of the real app', () => {
  const run = useRun();

  // Past ten Node warns of a leak at every start, and a real one would hide behind that line.
  it('loads its page again by itself when it did not load, saying meanwhile that Scia is starting (#813)', async () => {
    const { app, origin } = await run.launch(await run.profile());

    await app.evaluate(
      ({ session }, urls) => {
        session.defaultSession.webRequest.onBeforeRequest({ urls }, (_request, answer) => {
          answer({ cancel: true });
        });
      },
      [`${origin}/*`],
    );
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.reload();
    });
    await until(async () => (await addressOf(app)).startsWith('data:text/html'));

    await app.evaluate(({ session }) => {
      session.defaultSession.webRequest.onBeforeRequest(null);
    });
    await until(() => showsTheField(app));
  });

  it('loads its page again by itself when the process of the page ended (#813)', async () => {
    const profile = await run.profile();
    const { app } = await run.launch(profile);

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.forcefullyCrashRenderer();
    });

    await until(async () => (await profile.log()).includes('window_page_gone'));
    await until(() => showsTheField(app));
  });

  it('listens for its closing once, however many requests the bridge has (#694)', async () => {
    const { app } = await run.launch(await run.profile());

    const listeners = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.listenerCount('closed'),
    );

    expect(listeners).toBeLessThan(10);
  });
});
