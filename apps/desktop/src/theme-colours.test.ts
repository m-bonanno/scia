import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DEFAULT_FONT, Font, FONTS } from '@scia/contracts/font';
import { ColourScheme, DEFAULT_THEME, Theme, THEMES, WINDOW_COLOURS } from '@scia/contracts/theme';
import { describe, expect, it } from 'vitest';
import { titleBarOverlay } from './engine/title-bar.ts';

type Tokens = Record<string, string | undefined>;

const RENDERER = join(import.meta.dirname, '..', '..', 'renderer', 'src');
const sheet = (name: string) => readFileSync(join(RENDERER, name), 'utf8');
const MAIN = join(RENDERER, 'main.tsx');
// ViraUI's own theme, under Scia's.
const viraSheet = readFileSync(createRequire(MAIN).resolve('@viraui/foundation/vira.css'), 'utf8');

const styles = sheet('themes.css');
const pageRules = sheet('styles.css');

// A block without a name is the default theme's: the page wears it before anything names one.
function themesOf(css: string): Map<string, Tokens> {
  const themes = new Map<string, Tokens>();
  for (const [, name, body] of css.matchAll(/:root(?:\[data-theme='([\w-]+)'\])?\s*\{([^}]*)\}/g)) {
    const tokens: Tokens = {};
    for (const [, token, value] of (body ?? '').matchAll(/--([\w-]+):\s*([^;]+);/g)) {
      if (token !== undefined) tokens[token] = value?.trim();
    }
    themes.set(name ?? DEFAULT_THEME, tokens);
  }
  return themes;
}

const LIGHT = '@media (prefers-color-scheme: light)';

function variantsOf(css: string): Record<ColourScheme, Map<string, Tokens>> {
  const lightStart = css.indexOf(LIGHT);
  return {
    [ColourScheme.Dark]: themesOf(css.slice(0, lightStart)),
    [ColourScheme.Light]: themesOf(css.slice(lightStart)),
  };
}

const page = variantsOf(styles);

const variants = THEMES.flatMap((theme) =>
  Object.values(ColourScheme).map((scheme) => ({ theme, scheme })),
);

function tokensOf(theme: string, scheme: ColourScheme): Tokens {
  return page[scheme].get(theme) ?? {};
}

function linear(hex: string): number[] {
  return [1, 3, 5]
    .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
}

// WCAG 2.2: the relative luminance of an sRGB colour, and the contrast of two.
function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = linear(hex);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [lighter = 0, darker = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

// `ink` laid over `ground`, `share` of it.
function over(ground: string, ink: string, share: number): string {
  const channel = (hex: string, start: number) => parseInt(hex.slice(start, start + 2), 16);
  return `#${[1, 3, 5]
    .map((start) => channel(ground, start) * (1 - share) + channel(ink, start) * share)
    .map((mixed) => Math.round(mixed).toString(16).padStart(2, '0'))
    .join('')}`;
}

// `oklab(from hex calc(l + step) a b)`: in OKLab a step of lightness is the same step of the cube
// root of what each of the eye's three cones takes in.
function stepped(hex: string, step: number): string {
  const [red = 0, green = 0, blue = 0] = linear(hex);
  const [long = 0, medium = 0, short = 0] = [
    0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue,
    0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue,
    0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue,
  ].map((cone) => (Math.cbrt(cone) + step) ** 3);
  return `#${[
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ]
    .map((channel) => Math.min(1, Math.max(0, channel)))
    .map((channel) =>
      channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055,
    )
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

// 1.4.3: text against what it is written on.
const TEXT = 4.5;
// 1.4.11: what is not text and has to be seen — a bar on its track, an icon, the focus outline.
const NOT_TEXT = 3;

// Every pair the page puts one on the other (apps/renderer/src: the classes that name them).
const PAIRS: readonly (readonly [string, string, number])[] = [
  ['foreground', 'background', TEXT],
  ['foreground', 'surface', TEXT],
  ['foreground', 'surface-hover', TEXT],
  ['foreground', 'tonal', TEXT],
  ['muted-foreground', 'background', TEXT],
  // Also a field's placeholder, which alone draws the key's field on its card at rest (#66).
  ['muted-foreground', 'surface', TEXT],
  ['muted-foreground', 'surface-hover', TEXT],
  ['muted-foreground', 'tonal', TEXT],
  ['destructive', 'background', TEXT],
  ['destructive', 'surface', TEXT],
  ['destructive', 'surface-hover', TEXT],
  ['accent-foreground', 'accent', TEXT],
  // The words of the page's main button, which say what it is: its ground is held to nothing.
  ['primary-foreground', 'primary', TEXT],
  ['destructive-foreground', 'destructive', TEXT],
  ['accent', 'background', NOT_TEXT],
  ['accent', 'surface', NOT_TEXT],
  ['accent', 'surface-hover', NOT_TEXT],
  ['accent', 'tonal', NOT_TEXT],
  ['paused', 'tonal', NOT_TEXT],
  ['destructive', 'tonal', NOT_TEXT],
  ['ring', 'background', NOT_TEXT],
  ['ring', 'surface', NOT_TEXT],
  // A focused button of a row under the pointer; the × inside a notice.
  ['ring', 'surface-hover', NOT_TEXT],
  ['ring', 'tonal', NOT_TEXT],
  // The scrollbar's thumb, at rest and under the pointer, on the grounds of the areas that
  // scroll: the list, the AllDebrid page and Settings on the page's, a menu on a surface (#154,
  // #206).
  ['muted-foreground', 'background', NOT_TEXT],
  ['muted-foreground', 'surface', NOT_TEXT],
  ['foreground', 'background', NOT_TEXT],
  ['foreground', 'surface', NOT_TEXT],
];

describe('the themes of the page', () => {
  it('are the ones a person can choose, each in a dark and a light variant', () => {
    expect([...page.dark.keys()].sort()).toEqual([...THEMES].sort());
    expect([...page.light.keys()].sort()).toEqual([...THEMES].sort());
  });

  it.each(variants)('$theme defines every token in its $scheme variant', ({ theme, scheme }) => {
    const reference = Object.keys(tokensOf(DEFAULT_THEME, ColourScheme.Dark)).sort();

    expect(reference).toContain('background');
    expect(Object.keys(tokensOf(theme, scheme)).sort()).toEqual(reference);
  });

  it.each(variants)(
    '$theme keeps its text and its marks readable in its $scheme variant',
    ({ theme, scheme }) => {
      const tokens = tokensOf(theme, scheme);
      const short = PAIRS.flatMap(([on, under, least]) => {
        const ratio = contrast(tokens[on] ?? '', tokens[under] ?? '');
        return ratio >= least
          ? []
          : [`${on} on ${under}: ${ratio.toFixed(2)}, under ${String(least)}`];
      });

      expect(short).toEqual([]);
    },
  );
});

// A paused bar is a tone of its own, darker than a running one (the owner, #58). In the three
// variants below "darker" cannot be built without the paused bar coming out less distinct from
// a running one than the lighter tone it keeps (1.29:1, 1.16:1 and 1.34:1 at best).
const PAUSED_LIGHTER_THAN_THE_ACCENT: readonly { theme: Theme; scheme: ColourScheme }[] = [
  { theme: Theme.BlackTie, scheme: ColourScheme.Light },
  { theme: Theme.Earth, scheme: ColourScheme.Dark },
  { theme: Theme.WoodFloor, scheme: ColourScheme.Dark },
];

describe('a paused bar', () => {
  it.each(variants)(
    'is told from a running one by its tone in $theme, $scheme',
    ({ theme, scheme }) => {
      const { paused = '', accent = '' } = tokensOf(theme, scheme);
      const lighter = PAUSED_LIGHTER_THAN_THE_ACCENT.some(
        (variant) => variant.theme === theme && variant.scheme === scheme,
      );

      // A value in another form would read as no luminance at all, and as "darker".
      expect([paused, accent]).toEqual([
        expect.stringMatching(/^#[0-9a-f]{6}$/i),
        expect.stringMatching(/^#[0-9a-f]{6}$/i),
      ]);
      expect(luminance(paused) > luminance(accent)).toBe(lighter);
      expect(paused).not.toBe(accent);
    },
  );
});

// A folder's bar draws a failed file beside a completed one, and not everybody tells them apart by hue:
// in the theme the page wears by default their lightness differs too.
describe('a failed bar', () => {
  it.each(Object.values(ColourScheme))(
    'is told from a completed one by its lightness in the default theme, %s',
    (scheme) => {
      const { destructive = '', accent = '' } = tokensOf(DEFAULT_THEME, scheme);

      expect(contrast(destructive, accent)).toBeGreaterThanOrEqual(1.4);
    },
  );
});

// A state of the page is a pair too: selected text is written on the selection's own ground,
// whatever was under it.
describe('selected text', () => {
  const rule = /::selection\s*\{([^}]*)\}/.exec(pageRules)?.[1] ?? '';

  it('is two tokens that every theme holds to the contrast of text', () => {
    const ground = /background:\s*var\(--([\w-]+)\);/.exec(rule)?.[1];
    const text = /(?:^|\s)color:\s*var\(--([\w-]+)\);/.exec(rule)?.[1];

    expect(PAIRS).toContainEqual([text, ground, TEXT]);
  });
});

// Rows selected (#411) are pairs too, in every state they are drawn in.
describe('the rows selected', () => {
  // Two levels, the page and what stands on it: a card selected, or under the pointer, is no hole.
  it.each(variants)('stand above the page in $theme, $scheme', ({ theme, scheme }) => {
    const { background = '', 'surface-hover': chosen = '' } = tokensOf(theme, scheme);

    expect(luminance(chosen)).toBeGreaterThan(luminance(background));
  });

  it('hold every pairing the selection draws', () => {
    for (const pair of [
      // The tile, the row's check box: the accent on the selected row's ground, and on a group's
      // card at rest while only some of its files are selected; its check or minus on it.
      ['accent', 'surface-hover', NOT_TEXT],
      ['accent', 'surface', NOT_TEXT],
      ['accent-foreground', 'accent', TEXT],
      // The empty box while anything is selected, and the kind's icon at rest, on the tile.
      ['muted-foreground', 'tonal', TEXT],
      // A selected row's text on its ground: its name, its line, a failure.
      ['foreground', 'surface-hover', TEXT],
      ['muted-foreground', 'surface-hover', TEXT],
      ['destructive', 'surface-hover', TEXT],
      // The focus outline of a row on the page, on its card at rest, and selected.
      ['ring', 'background', NOT_TEXT],
      ['ring', 'surface', NOT_TEXT],
      ['ring', 'surface-hover', NOT_TEXT],
      // The bar: "N selected", and Remove asking to throw unfinished bytes away. The grounds of its
      // other words are ViraUI's, below.
      ['foreground', 'background', TEXT],
      ['destructive-foreground', 'destructive', TEXT],
    ] as const) {
      expect(PAIRS).toContainEqual(pair);
    }
  });
});

// The search field and the kind menu (#489): every pair they draw, in every state.
describe('the search and the kind menu', () => {
  it('hold every pairing they draw', () => {
    for (const pair of [
      // The placeholder; what is typed, and the field's icons.
      ['muted-foreground', 'surface', TEXT],
      ['foreground', 'surface', TEXT],
      // The search folded and the menu at rest: icons on the page.
      ['foreground', 'background', TEXT],
      // The focus outline of the field, the menu and the buttons.
      ['ring', 'background', NOT_TEXT],
    ] as const) {
      expect(PAIRS).toContainEqual(pair);
    }
  });
});

// A class no sheet knows draws nothing and says nothing, and a rule no class asks for is dead (#564).
describe('the classes of the page', () => {
  const code = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
    .map(sheet)
    .join('\n');
  const rules = [pageRules, sheet('vira-overrides.css')]
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const defined = new Set(
    [...rules.matchAll(/(?<!\w)\.([a-z][\w-]*)/g)].map(([, name = '']) => name),
  );

  const worn = [...code.matchAll(/className=(?:"[^"]*"|\{[^}]*\})/g)]
    .flatMap(([given]) => [...given.matchAll(/["']([^"']*)["']/g)])
    .flatMap(([, names = '']) => names.split(' '));

  it('are each defined by a sheet', () => {
    expect(worn.length).toBeGreaterThan(20);
    expect(worn.filter((name) => !defined.has(name))).toEqual([]);
  });

  it('are each worn by the page', () => {
    expect([...defined].filter((name) => !worn.includes(name))).toEqual([]);
  });
});

// ViraUI's components draw with their own variables, which read the themes' tokens (#549): each
// colour but the ink of its fills is one the pairs above hold, in every theme and both variants.
describe('the colours the themes give ViraUI', () => {
  const given = new Map(
    [...sheet('vira-theme.css').matchAll(/^\s*--([\w-]+):\s*(.+);$/gm)].map(
      ([, name = '', value = '']) => [name, value],
    ),
  );
  const tokenOf = (name: string) => /^var\(--([\w-]+)\)$/.exec(given.get(name) ?? '')?.[1];

  // A button's ground is that ink over whatever is under the button, 3 % more of it under the
  // pointer.
  it.each(variants)('keep a button’s words readable in $theme, $scheme', ({ theme, scheme }) => {
    const { foreground = '', ...tokens } = tokensOf(theme, scheme);
    const ink = Number(/ (\d+)%\)$/.exec(given.get('global-contrast') ?? '')?.[1]) / 100 + 0.03;
    const ratios = ['background', 'surface', 'surface-hover', 'tonal'].map((under) => [
      under,
      contrast(foreground, over(tokens[under] ?? '', foreground, ink)),
    ]);

    expect(ratios.filter(([, ratio]) => !(Number(ratio) >= TEXT))).toEqual([]);
  });

  // "Download" with nothing to send, and "Connect" with no key typed.
  it.each(variants)(
    'keep a button that does nothing readable in $theme, $scheme',
    ({ theme, scheme }) => {
      const [, light, dark] =
        /--global-disabled-background: light-dark\(oklab\(from oklab\(0% 0 0\) l a b \/ ([\d.]+)\), oklab\(from oklab\(100% 0 0\) l a b \/ ([\d.]+)\)\)/.exec(
          viraSheet,
        ) ?? [];
      const { surface = '', 'muted-foreground': words = '' } = tokensOf(theme, scheme);
      const ground =
        scheme === ColourScheme.Light
          ? over(surface, '#000000', Number(light))
          : over(surface, '#ffffff', Number(dark));

      expect(tokenOf('global-disabled-foreground')).toBe('muted-foreground');
      expect(contrast(words, ground)).toBeGreaterThanOrEqual(TEXT);
    },
  );

  it('are tokens every theme defines', () => {
    const tokens = Object.keys(tokensOf(DEFAULT_THEME, ColourScheme.Dark));
    const foreign = [...given].filter(
      ([name, value]) =>
        !/^(?:effect|radius|corner|font)-/.test(name) &&
        !tokens.includes(/var\(--([\w-]+)\)/.exec(value)?.[1] ?? ''),
    );

    expect(given.size).toBeGreaterThan(0);
    expect(foreign).toEqual([]);
  });

  // The owner, #606 and #685: a theme changes the colours, never the shape of what is drawn, nor its
  // letters.
  it('come with the same corners and letters in every theme', () => {
    const shared = (name: string) => sheet(name).match(/--(?:radius|corner|font)-[^;]+/g) ?? [];

    expect(shared('vira-theme.css')).toEqual([
      '--radius-xs: 0.375rem',
      '--radius-s: 0.75rem',
      '--radius-m: 1.125rem',
      '--radius-l: 2.25rem',
      '--corner-shape: round',
      '--font-family-body: var(--letters)',
      '--font-family-heading: var(--letters)',
    ]);
    expect(shared('themes.css')).toEqual([]);
  });

  // The sheet sets the same names as ViraUI's on `:root`: the later one wins, and a name ViraUI no
  // longer has would be set for nothing.
  it('reach ViraUI: their sheet sets names of its theme, and is loaded after it', () => {
    const own = 'vira-theme.css';
    const loaded = [...readFileSync(MAIN, 'utf8').matchAll(/^import '(.+\.css)';$/gm)].map(
      ([, name]) => name,
    );
    const names = [...sheet(own).matchAll(/^\s*--([\w-]+):/gm)].map(([, name = '']) => name);

    expect(names).not.toEqual([]);
    expect(names.filter((name) => !viraSheet.includes(`--${name}:`))).toEqual([]);
    expect(loaded.indexOf(`./${own}`)).toBeGreaterThan(
      loaded.indexOf('@viraui/foundation/vira.css'),
    );
  });

  it.each([
    ['text', 'global-foreground', TEXT],
    ['secondary text', 'global-muted', TEXT],
    ['a placeholder', 'global-disabled-foreground', TEXT],
    ['a link', 'global-interactive-text', TEXT],
    ['a failure', 'highlight-red', TEXT],
    ['the focus outline', 'global-outline', NOT_TEXT],
  ])('hold %s on the page and on a card', (_, ink, least) => {
    for (const ground of ['global-background', 'base-1']) {
      expect(PAIRS).toContainEqual([tokenOf(ink), tokenOf(ground), least]);
    }
  });

  // ViraUI thins this ink itself, to 10 % for a button at rest in light: a theme's `border`,
  // thinned so, is 1.04:1 on the page.
  it('leave the ink of its fills translucent, over any ground', () => {
    expect(given.get('global-contrast')).toMatch(
      /^oklab\(from var\(--foreground\) l a b \/ \d+%\)$/,
    );
  });
});

describe('the page’s style sheets', () => {
  const sheets = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter(
    (name) => name.endsWith('.css') && name !== 'themes.css',
  );

  it.each(sheets)('%s writes no hex and no colour function of its own', (name) => {
    const rules = sheet(name).replace(/\/\*[\s\S]*?\*\//g, '');
    const raw =
      /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\((?!from var\()/gi;

    expect(rules.match(raw)).toBeNull();
  });
});

// The token one of Scia's rules over ViraUI gives to a variable of a component.
function givenIn(rule: string, variable: string): string | undefined {
  return new RegExp(`--${variable}:\\s*var\\(--([\\w-]+)\\)`).exec(bodyOf(rule))?.[1];
}

function bodyOf(rule: string): string {
  const rules = sheet('vira-overrides.css');
  const at = rules.indexOf(rule);
  return at < 0 ? '' : rules.slice(at, rules.indexOf('}', at));
}

describe('a switch', () => {
  // On, ViraUI draws its thumb black or white, whichever is seen on the track.
  it('has an edge and a thumb off, and a track on, that every theme holds to 3:1 on a card', () => {
    const rule = '.switch:not([data-checked]) {';
    const edge = /box-shadow: inset 0 0 0 1px var\(--([\w-]+)\)/.exec(bodyOf(rule))?.[1];

    expect(PAIRS).toContainEqual([edge, 'surface', NOT_TEXT]);
    expect(givenIn(rule, 'vui-switch-thumb-background')).toBe(edge);
    // A full track is a switch that is on.
    expect(bodyOf(rule)).toContain('--vui-switch-track-background: transparent;');
    const on = /--global-primary:\s*var\(--([\w-]+)\)/.exec(sheet('vira-theme.css'))?.[1];
    expect(PAIRS).toContainEqual([on, 'surface', NOT_TEXT]);
  });
});

// ViraUI fills its primary button with the accent, which is only drawn in Scia.
describe('the one action a question leads to', () => {
  it('has a label that every theme holds to 4.5:1 on its ground', () => {
    const rule = ".primary-fill:not(:disabled, [aria-disabled='true']) {";

    expect(PAIRS).toContainEqual([
      givenIn(rule, 'vui-button-color'),
      givenIn(rule, 'vui-button-background'),
      TEXT,
    ]);
  });

  // ViraUI's step of lightness under the pointer, the way that keeps its words readable in every
  // theme.
  it.each(variants)(
    'changes under the pointer and stays readable in $theme, $scheme',
    ({ theme, scheme }) => {
      const steps = [
        ...sheet('vira-overrides.css').matchAll(
          /oklab\(from var\(--primary\) calc\(l ([+-]) ([\d.]+)\) a b\)/g,
        ),
      ].map(([, sign = '', size = '']) => Number(sign + size));
      const step = steps[scheme === ColourScheme.Light ? 0 : 1] ?? 0;
      const { primary = '', 'primary-foreground': label = '' } = tokensOf(theme, scheme);

      expect(stepped(primary, step)).not.toBe(primary);
      expect(contrast(label, stepped(primary, step))).toBeGreaterThanOrEqual(TEXT);
    },
  );
});

describe('a field whose text was refused', () => {
  it('keeps a focus outline that every theme holds above 3:1', () => {
    const rule = /input\[data-invalid\]\[data-dirty\]\) \{\s*outline-color: var\(--([\w-]+)\)/;
    const outline = rule.exec(sheet('vira-overrides.css'))?.[1];

    expect(PAIRS).toContainEqual([outline, 'background', TEXT]);
    expect(PAIRS).toContainEqual([outline, 'surface', TEXT]);
  });
});

// The scrollbar is in the page's tokens, ViraUI's and the page's own where ViraUI draws none: the
// system's has arrow buttons and no theme.
describe('the scrollbar', () => {
  const groundOf = (selector: string) => {
    const at = pageRules.indexOf(`${selector} {`);
    const rule = at < 0 ? '' : pageRules.slice(at, pageRules.indexOf('}', at));
    return /background:\s*var\(--([\w-]+)\)/.exec(rule)?.[1];
  };

  it.each([
    ['at rest', '::-webkit-scrollbar-thumb'],
    ['under the pointer', '::-webkit-scrollbar-thumb:hover'],
  ])('wears a thumb %s that every theme holds to 3:1 on every ground that scrolls', (_, rule) => {
    const thumb = groundOf(rule);

    expect(PAIRS).toContainEqual([thumb, 'background', NOT_TEXT]);
    expect(PAIRS).toContainEqual([thumb, 'surface', NOT_TEXT]);
  });

  it.each([
    ['at rest', '[data-scrollbar] {'],
    ['under the pointer', '[data-scrollbar] > [data-orientation] > :hover {'],
  ])(
    'gives ViraUI’s thumb %s a tone that every theme holds to 3:1 on every ground that scrolls',
    (_, rule) => {
      const thumb = givenIn(rule, 'vui-scroll-area-thumb-background');

      expect(PAIRS).toContainEqual([thumb, 'background', NOT_TEXT]);
      expect(PAIRS).toContainEqual([thumb, 'surface', NOT_TEXT]);
    },
  );

  // Chromium lets the standard properties win over its own pseudo-elements, and with them it
  // draws its arrow buttons again.
  it('is not handed back to the system by the standard properties', () => {
    expect(pageRules).not.toMatch(/scrollbar-(width|color)\s*:/);
  });

  it('is taken back from ViraUI, whose reset sets them on everything', () => {
    const everything = /\*,\s*::before,\s*::after\s*\{([^}]*)\}/.exec(
      sheet('vira-overrides.css'),
    )?.[1];

    expect(everything).toContain('scrollbar-width: auto;');
    expect(everything).toContain('scrollbar-color: auto;');
  });
});

// The owner, #723: chosen apart from the theme, and carried by Scia, licence and all.
describe('the letters', () => {
  const css = sheet('fonts.css');
  const packages = [...css.matchAll(/@import '(@fontsource-variable\/([\w-]+))\/index\.css';/g)];
  const lettersOf = (selector: string) =>
    css.split(`${selector} {`)[1]?.match(/--letters: ([^;]+);/)?.[1];

  it.each(FONTS)('of %s are a list that ends in the system’s own', (font) => {
    const letters = lettersOf(font === DEFAULT_FONT ? ':root' : `:root[data-font='${font}']`);

    expect(letters).toMatch(/(?:^|, )system-ui, sans-serif$/);
    expect(letters === 'system-ui, sans-serif').toBe(font === Font.System);
  });

  it('name no font Scia does not carry', () => {
    const carried = packages.flatMap(([, name = '']) => [
      ...readFileSync(createRequire(MAIN).resolve(`${name}/index.css`), 'utf8').matchAll(
        /font-family: ('[^']+')/g,
      ),
    ]);
    const named = [...css.matchAll(/--letters: ([^;]+);/g)].flatMap(
      ([, list = '']) => list.match(/'[^']+'/g) ?? [],
    );

    expect(named.length).toBeGreaterThan(0);
    expect([...new Set(carried.map(([, family]) => family))].toSorted()).toEqual(
      [...new Set(named)].toSorted(),
    );
  });

  it.each(packages.map(([, name = '', folder = '']) => ({ name, folder })))(
    'of $name travel with their licence',
    ({ folder }) => {
      const licence = readFileSync(
        join(import.meta.dirname, '..', 'third-party', folder, 'LICENSE.txt'),
        'utf8',
      );

      expect(licence).toContain('SIL OPEN FONT LICENSE Version 1.1');
    },
  );
});

describe('the extension’s pages', () => {
  const extensionSheet = readFileSync(
    join(import.meta.dirname, '..', '..', 'extension', 'static', 'ui.css'),
    'utf8',
  );

  it('take every colour from the app’s themes', () => {
    expect(extensionSheet).toContain("@import '../../renderer/src/themes.css';");
    expect(extensionSheet).not.toMatch(/#[0-9a-f]{3,8}\b(?=[^{}]*;)/i);
    // Left to the browser, it is a grey of its own that some themes' fields swallow.
    expect(extensionSheet).toMatch(/::placeholder \{\s*color: var\(--muted-foreground\);/);
    const asked = [...extensionSheet.matchAll(/var\(--([\w-]+)\)/g)]
      .map(([, token]) => token)
      .filter((token) => token !== 'letters');
    expect(asked).not.toEqual([]);
    for (const { theme, scheme } of variants)
      expect(Object.keys(tokensOf(theme, scheme))).toEqual(expect.arrayContaining(asked));
  });

  it('are written in the letters of the app', () => {
    expect(extensionSheet).toContain("@import '../../renderer/src/fonts.css';");
    expect(extensionSheet).toMatch(/\nbody \{[^}]*\bfont: [^;]+ var\(--letters\);/);
  });

  // One colour for both variants, white on it: the light accent, the darker of the two.
  it('have a badge in the light accent of the default theme', () => {
    const background = readFileSync(
      join(import.meta.dirname, '..', '..', 'extension', 'src', 'background.ts'),
      'utf8',
    );

    expect(/BADGE_COLOUR = '(#[0-9a-f]{6})'/.exec(background)?.[1]).toBe(
      tokensOf(DEFAULT_THEME, ColourScheme.Light).accent,
    );
  });
});

// The window's own buttons, focused and not, are an icon on the page itself (#155), which ViraUI dims
// while Settings is open (#569).
describe('the window’s own buttons', () => {
  const dialog = readFileSync(createRequire(MAIN).resolve('@viraui/react/dialog.css'), 'utf8');
  const left = Number(/backdrop-filter:\s*brightness\((\d+)%\)/.exec(dialog)?.[1]) / 100;

  it.each(variants)(
    'are seen on the page, dimmed or not, in $theme, $scheme',
    ({ theme, scheme }) => {
      const { background = '' } = tokensOf(theme, scheme);
      const dimmed = over(background, '#000000', 1 - left);
      for (const focused of [true, false]) {
        const { symbolColor } = titleBarOverlay(theme, scheme, focused);

        expect(contrast(symbolColor, background)).toBeGreaterThanOrEqual(NOT_TEXT);
        expect(contrast(symbolColor, dimmed)).toBeGreaterThanOrEqual(NOT_TEXT);
      }
    },
  );
});

// Main paints the window before the page loads, so the two must agree on the colours.
describe('the window colours main paints with', () => {
  it.each(variants)('are the page’s own in $theme, $scheme', ({ theme, scheme }) => {
    const tokens = tokensOf(theme, scheme);

    expect(WINDOW_COLOURS[theme][scheme]).toEqual({
      background: tokens.background,
      foreground: tokens.foreground,
      inactiveForeground: tokens['muted-foreground'],
    });
  });
});

// DESIGN.md writes the default theme's colours a second time, for the design skill to read.
describe('the colours DESIGN.md records', () => {
  const design = readFileSync(join(import.meta.dirname, '..', '..', '..', 'DESIGN.md'), 'utf8');
  const colours = /^colors:\n((?: {2}.+\n)+)/m.exec(design)?.[1] ?? '';
  const recorded: Tokens = {};
  for (const [, token, value] of colours.matchAll(/^ {2}([\w-]+): '(.+)'$/gm)) {
    if (token !== undefined) recorded[token] = value;
  }

  it('are the default theme’s, the light variant’s under names ending in -light', () => {
    const light = Object.entries(tokensOf(DEFAULT_THEME, ColourScheme.Light)).map(
      ([token, value]) => [`${token}-light`, value],
    );
    expect(recorded).toEqual({
      ...tokensOf(DEFAULT_THEME, ColourScheme.Dark),
      ...Object.fromEntries(light),
    });
  });
});
