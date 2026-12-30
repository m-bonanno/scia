import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import config from '../eslint.config.js';

// eslint.config.js as `npm run lint` reads it, with type-aware linting off: the examples are text
// at paths no tsconfig holds, and the rules held here read no types. Imported here rather than
// loaded by ESLint from its path: Vitest then sees the rules it imports, and `npm run mutate` runs
// this spec against a mutant of scripts/lint/no-fixed-sleep.mjs.
const eslint = new ESLint({
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  overrideConfigFile: true,
  overrideConfig: [...config, tseslint.configs.disableTypeChecked],
});

const RULES = new Set(['no-restricted-syntax', 'scia/no-fixed-sleep']);

async function flagsOf(filePath, code) {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  const fatal = messages.find((message) => message.fatal);
  if (fatal) throw new Error(`${filePath} does not parse: ${fatal.message}`);
  return messages.filter((message) => RULES.has(message.ruleId)).map(({ message }) => message);
}

const COMPONENT = 'apps/renderer/src/features/downloads/example.tsx';
const PAGE_MODULE = 'apps/renderer/src/components/example.ts';
const RENDERER_SPEC = 'apps/renderer/src/features/downloads/example.test.tsx';
const CORE = 'packages/core/src/example.ts';
const CORE_SPEC = 'packages/core/src/example.test.ts';
const ENGINE = 'apps/server/src/example.ts';
const ENGINE_SPEC = 'apps/server/src/example.int.test.ts';
const MAIN = 'apps/desktop/src/example.ts';
const MAIN_ENGINE = 'apps/desktop/src/engine/example.ts';
const MAIN_SPEC = 'apps/desktop/src/engine/example.test.ts';
const E2E_SPEC = 'apps/desktop/e2e/example.e2e.test.ts';
const E2E_HELPER = 'apps/desktop/e2e/example.ts';
const SCRIPT = 'scripts/example.mjs';
const SCRIPT_SPEC = 'scripts/example.test.mjs';

// The page's code: a component, and a module such as features/downloads/bar-fill.ts.
const PAGE = [COMPONENT, PAGE_MODULE];

const RAW_COLOUR = expect.stringMatching(/^A raw colour/);
const TO_FIXED = expect.stringMatching(/^Never `toFixed`/);
const BY_HAND = expect.stringMatching(/^A control made by hand/);
const SEPARATOR = expect.stringMatching(/^A hard-coded `\\` separator/);
const SLEEP = expect.stringMatching(/^A fixed sleep/);
const TEMP_FOLDER = expect.stringMatching(/^A folder of a fixed name/);
const ERROR_WRITTEN = expect.stringMatching(/^An error's own words/);
const WALL_CLOCK = expect.stringMatching(/^Take the time as an argument/);

const asText = (text) => `export const a = '${text}';`;

describe('raw colours in the renderer (apps/renderer/CLAUDE.md)', () => {
  it.each([['#fff'], ['#fff8'], ['#1e1e1e'], ['#00000080'], ['#FFF'], ['color: #fff;']])(
    'flags a hex: %s',
    async (text) => {
      for (const path of PAGE) expect(await flagsOf(path, asText(text))).toEqual([RAW_COLOUR]);
    },
  );

  it.each([
    ['rgb(0 0 0)'],
    ['rgba(0, 0, 0, 0.5)'],
    ['hsl(0 0% 0%)'],
    ['hsla(0, 0%, 0%, 0.5)'],
    ['hwb(0 0% 0%)'],
    ['lab(50% 0 0)'],
    ['lch(50% 0 0)'],
    ['oklab(0.5 0 0)'],
    ['oklch(0.7 0.1 200)'],
    ['color(srgb 0 0 0)'],
    ['color-mix(in srgb, var(--accent), transparent)'],
  ])('flags a colour function: %s', async (text) => {
    for (const path of PAGE) expect(await flagsOf(path, asText(text))).toEqual([RAW_COLOUR]);
  });

  it('flags a raw colour in a template and in JSX', async () => {
    expect(
      await flagsOf(COMPONENT, 'export const a = (hue: number) => `hsl(${String(hue)} 50% 50%)`;'),
    ).toEqual([RAW_COLOUR]);
    expect(
      await flagsOf(COMPONENT, 'export const A = () => <i style={{ color: "#fff" }} />;'),
    ).toEqual([RAW_COLOUR]);
  });

  it('flags an id or an issue number spelled in hex digits: the trade of a rule that reads text', async () => {
    expect(await flagsOf(COMPONENT, asText('#add'))).toEqual([RAW_COLOUR]);
    expect(await flagsOf(COMPONENT, asText('(#138)'))).toEqual([RAW_COLOUR]);
  });

  it('leaves a named colour to the review (#400)', async () => {
    expect(await flagsOf(COMPONENT, 'export const s = { color: "white" };')).toEqual([]);
  });

  it.each([
    ['var(--accent)'],
    ['collab(2)'],
    ['#main'],
    ['#fade-in'],
    ['#abcde'],
    ['#1234567'],
    ['note#fff'],
    ['1#fff'],
    ['x-#fff'],
  ])('leaves a token, and a hex that does not stand alone, alone: %s', async (text) => {
    for (const path of PAGE) expect(await flagsOf(path, asText(text))).toEqual([]);
  });

  it('leaves the renderer’s specs to their own words, an issue number among them', async () => {
    expect(await flagsOf(RENDERER_SPEC, asText('keeps the bar (#138)'))).toEqual([]);
  });
});

describe('`toFixed` in the renderer (apps/renderer/CLAUDE.md)', () => {
  it.each([
    ['export const a = (n: number) => n.toFixed(1);'],
    ['export const a = (n?: number) => n?.toFixed(1);'],
    ["export const a = (n: number) => n['toFixed'](1);"],
    ['export const a = (ns: number[]) => ns.map((n) => n.toFixed(0)).join(", ");'],
  ])('flags %s', async (code) => {
    for (const path of PAGE) expect(await flagsOf(path, code)).toEqual([TO_FIXED]);
  });

  it('leaves the engine and the renderer’s specs alone', async () => {
    const code = 'export const a = (n: number) => n.toFixed(1);';

    expect(await flagsOf(ENGINE, code)).toEqual([]);
    expect(await flagsOf(RENDERER_SPEC, code)).toEqual([]);
  });
});

describe('a control made by hand in the renderer (CLAUDE.md, #548)', () => {
  it.each([['button'], ['dialog'], ['input'], ['select'], ['textarea']])(
    'flags a <%s>, wherever it is drawn',
    async (tag) => {
      expect(await flagsOf(COMPONENT, `export const a = <${tag} />;`)).toEqual([BY_HAND]);
      expect(await flagsOf(COMPONENT, `export const a = <Row render={<${tag} />} />;`)).toEqual([
        BY_HAND,
      ]);
    },
  );

  it.each([
    ['<div role="dialog" />'],
    ['<ul role="menu" />'],
    ['<li role="menuitemradio" />'],
    ['<span role="button" tabIndex={0} />'],
    ['<a href="https://scia.app" />'],
  ])('flags a window, a menu, a button or a link made of another tag: %s', async (drawn) => {
    expect(await flagsOf(COMPONENT, `export const a = ${drawn};`)).toEqual([BY_HAND]);
  });

  it.each([
    ['<Dialog.Sheet><Button /><span /></Dialog.Sheet>'],
    ['<Text render={<a href="https://scia.app" />} />'],
    ['<Row role="button" />'],
    ['<div role="treegrid"><div role="row"><div role="gridcell" /></div></div>'],
  ])(
    'leaves ViraUI’s components, a link drawn by one and the list’s own grid alone: %s',
    async (drawn) => {
      expect(await flagsOf(COMPONENT, `export const a = ${drawn};`)).toEqual([]);
    },
  );

  it.each([
    { what: 'its variable', style: "'--vui-button-background': 'red'" },
    { what: 'its room', style: 'paddingInline: 0' },
    { what: 'its outline', style: "outline: 'none'" },
  ])('flags $what set over the look of ViraUI (#759)', async ({ style }) => {
    const code = `export const a = <Button style={{ ${style} }} />;`;

    expect(await flagsOf(COMPONENT, code)).toEqual([
      expect.stringMatching(/^A look of ViraUI set by Scia/),
    ]);
  });

  it('leaves where a component stands, and what Scia draws', async () => {
    const code =
      'export const a = [<Text key="a" style={{ order: 1 }} />, <div key="b" style={{ padding: 0 }} />];';

    expect(await flagsOf(COMPONENT, code)).toEqual([]);
  });

  it('leaves the specs alone', async () => {
    expect(await flagsOf(RENDERER_SPEC, 'export const a = <button />;')).toEqual([]);
  });

  it('keeps the other rules of the page', async () => {
    const both = "export const a = <i title={(1).toFixed(1)} style={{ color: '#fff' }} />;";

    expect(await flagsOf(COMPONENT, both)).toEqual(expect.arrayContaining([RAW_COLOUR, TO_FIXED]));
  });
});

describe('a hard-coded `\\` separator in a spec (docs/development/testing.md)', () => {
  it.each([
    ['export const p = (name: string) => `C:\\\\Users\\\\${name}`;'],
    ['export const p = (dir: string) => `${dir}\\\\file.txt`;'],
    ["export const p = (dir: string) => dir + '\\\\file.txt';"],
    ["export const p = (name: string) => 'C:\\\\' + name;"],
    ["export const p = (parts: string[]) => parts.join('\\\\');"],
    ["export const p = (key: string) => key.split('\\\\');"],
    ['export const r = (x: string) => new RegExp(`${x}\\\\d+`);'],
  ])('flags %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SEPARATOR]);
  });

  it('flags it in a spec of a script too', async () => {
    expect(await flagsOf(SCRIPT_SPEC, "export const p = (dir) => dir + '\\\\file.txt';")).toEqual([
      SEPARATOR,
    ]);
  });

  it.each([
    ["export const p = 'C:\\\\Windows';"],
    ['export const p = `C:\\\\Windows\\\\`;'],
    ['export const p = `\\\\\\\\server\\\\share`;'],
    ['export const p = (line: string) => `${line}\\n`;'],
    ["import { join } from 'node:path';\nexport const p = (dir: string) => join(dir, 'file.txt');"],
  ])('leaves a path that is a value, or built with `join`, alone: %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  it('leaves the engine alone, which builds the paths of the system it runs on', async () => {
    expect(
      await flagsOf(ENGINE, "export const p = (dir: string) => dir + '\\\\file.txt';"),
    ).toEqual([]);
  });
});

describe('a fixed sleep in a spec (docs/development/testing.md)', () => {
  it.each([
    ['await new Promise((resolve) => setTimeout(resolve, 50));'],
    ['await new Promise((resolve) => {\n  setTimeout(resolve, 50);\n});'],
    ['await new Promise(function (resolve) {\n  setTimeout(resolve, 50);\n});'],
    ['await new Promise(function wait(resolve) {\n  setTimeout(resolve, 50);\n});'],
    [
      'await new Promise<void>((resolve) => {\n  setTimeout(function () {\n    resolve();\n  }, 50);\n});',
    ],
    [
      'let done;\nawait new Promise((resolve) => {\n  done = resolve;\n  setTimeout(resolve, 50);\n});',
    ],
    ['await new Promise((resolve) => {\n  const timer = setTimeout(resolve, 50);\n});'],
    ['await new Promise((resolve) => {\n  return setTimeout(resolve, 50);\n});'],
    ['await new Promise<void>((resolve) => void setTimeout(resolve, 50));'],
    ['export const slow = () => new Promise((resolve) => setTimeout(() => resolve(1), 50));'],
    [
      'await new Promise<void>((resolve) => {\n  setTimeout(() => {\n    resolve();\n  }, 50);\n});',
    ],
    ['export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));'],
    ["import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep(50);"],
    ["import { setTimeout } from 'timers/promises';\nawait setTimeout(50);"],
    ["import * as timers from 'node:timers/promises';\nawait timers.setTimeout(50);"],
    ["import timers from 'node:timers/promises';\nawait timers.setTimeout(50);"],
    ["import { scheduler } from 'node:timers/promises';\nawait scheduler.wait(50);"],
    ["import * as timers from 'node:timers/promises';\nawait timers.scheduler.wait(50);"],
    ["import { setTimeout as sleep } from 'node:timers/promises';\nexport const pause = sleep;"],
    ["import * as timers from 'node:timers/promises';\nexport const pause = timers.setTimeout;"],
  ])('flags %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SLEEP]);
  });

  it.each([
    ['await new Promise((resolve) => globalThis.setTimeout(resolve, 50));'],
    [
      "import * as timers from 'node:timers';\nawait new Promise((resolve) => timers['setTimeout'](resolve, 50));",
    ],
    [
      'await new Promise<void>((resolve) => setTimeout((done: () => void) => done(), 50, resolve));',
    ],
    [
      'await new Promise<void>((resolve) => {\n  setTimeout(() => {\n    [1].forEach(() => resolve());\n  }, 50);\n});',
    ],
    ["import { promisify } from 'node:util';\nexport const sleep = promisify(setTimeout);"],
    ["import * as timers from 'node:timers/promises';\nawait timers['setTimeout'](50);"],
    ["import { 'setTimeout' as pause } from 'node:timers/promises';\nawait pause(50);"],
    ["import util from 'node:util';\nexport const sleep = util.promisify(setTimeout);"],
  ])('flags a sleep #400 found the rule blind to: %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SLEEP]);
  });

  it.each([
    [
      'declare const read: Promise<void>;\nexport const ended = new Promise<boolean>((resolve) => {\n  setTimeout(() => resolve(false), 50);\n  void read.then(() => resolve(true));\n});',
    ],
    [
      'declare const x: Promise<number>;\nawait Promise.race([x, new Promise((resolve) => setTimeout(() => resolve(-1), 1000))]);',
    ],
    [
      'declare const read: Promise<void>;\nexport const ended = new Promise<void>((resolve) => {\n  setTimeout(resolve, 50);\n  void read.then(resolve);\n});',
    ],
    [
      "import { setTimeout as sleep } from 'node:timers/promises';\ndeclare const x: Promise<number>;\nawait Promise.race([x, sleep(1000, -1)]);",
    ],
  ])('leaves a deadline that resolves a value alone (#400): %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  // These hold conditions of the rule's new roads, and pass against the rule before #400 too.
  it.each([
    [
      'declare const act: () => Promise<void>;\nawait Promise.all([act(), new Promise((resolve) => setTimeout(resolve, 50))]);',
    ],
    [
      'declare const rx: { race(all: unknown[]): Promise<unknown> };\nawait rx.race([new Promise((resolve) => setTimeout(resolve, 50))]);',
    ],
  ])('flags a sleep that is no race of Promise: %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SLEEP]);
  });

  it.each([
    [
      "declare const child: { on(event: 'exit', listener: () => void): void };\nsetTimeout(() => {\n  void new Promise<void>((resolve) => {\n    child.on('exit', () => resolve());\n  });\n}, 50);",
    ],
    [
      'declare const other: () => void;\nawait new Promise<void>((resolve) => setTimeout((done: () => void) => other(), 50, resolve));',
    ],
    [
      "import { promisify } from 'node:util';\nimport { execFile } from 'node:child_process';\nexport const run = promisify(execFile);",
    ],
  ])("leaves alone what only looks like a timer's road: %s", async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  it('flags a page left to wait', async () => {
    const code =
      'declare const page: { waitForTimeout(ms: number): Promise<void> };\nawait page.waitForTimeout(50);';

    expect(await flagsOf(E2E_SPEC, code)).toEqual([SLEEP]);
  });

  it('flags each wait of a sleep imported once', async () => {
    const code =
      "import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep(50);\nawait sleep(60);";

    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SLEEP, SLEEP]);
  });

  it('flags a sleep handed to a call, whatever that call is given first', async () => {
    const code =
      "import { setTimeout as sleep } from 'node:timers/promises';\ndeclare const later: (ms: number, wait: unknown) => void;\nlater(0, sleep);";

    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([SLEEP]);
  });

  it('flags it in a spec of the domain, of the renderer and of a script', async () => {
    const code = 'await new Promise((resolve) => setTimeout(resolve, 50));';

    expect(await flagsOf(CORE_SPEC, code)).toEqual([SLEEP]);
    expect(await flagsOf(RENDERER_SPEC, code)).toEqual([SLEEP]);
    expect(await flagsOf(SCRIPT_SPEC, code)).toEqual([SLEEP]);
  });

  it.each([
    [
      "declare const child: { on(event: 'exit', listener: () => void): void; kill(): void };\nawait new Promise<void>((resolve) => {\n  child.on('exit', resolve);\n  setTimeout(() => child.kill(), 5000);\n});",
    ],
    [
      "declare const socket: { once(event: 'connect', listener: () => void): void };\nawait new Promise<void>((resolve, reject) => {\n  socket.once('connect', resolve);\n  setTimeout(() => reject(new Error('no connect')), 2000);\n});",
    ],
    [
      "export const late = new Promise((_, reject) => setTimeout(() => reject(new Error('late')), 50));",
    ],
    ['declare const done: () => void;\nawait new Promise(() => setTimeout(done, 50));'],
    [
      "declare const child: { on(event: 'exit', listener: () => void): void; kill(): void };\nawait new Promise<void>((resolve) => {\n  child.on('exit', () => resolve());\n  setTimeout(() => child.kill(), 5000);\n});",
    ],
    [
      'declare const waiting: Array<() => void>;\nawait new Promise<void>((resolve) => setTimeout(() => waiting.push(resolve), 50));',
    ],
    [
      'declare const poll: (done: () => void, ms: number) => void;\nawait new Promise<void>((resolve) => poll(resolve, 50));',
    ],
  ])('leaves a deadline on a wait for a state alone: %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  it.each([
    ['await new Promise((resolve) => setTimeout(resolve, 0));'],
    ['await new Promise((resolve) => setTimeout(resolve));'],
    ["import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep(0);"],
    ["import { setTimeout as sleep } from 'node:timers/promises';\nawait sleep();"],
    ["import { scheduler } from 'node:timers/promises';\nawait scheduler.wait(0);"],
    ["import { scheduler } from 'node:timers/promises';\nawait scheduler.yield();"],
    ["import * as timers from 'node:timers/promises';\nawait timers.scheduler.yield();"],
    ["import { scheduler } from 'node:timers/promises';\nexport const next = scheduler.yield;"],
    ["import { setImmediate } from 'node:timers/promises';\nawait setImmediate();"],
    ["import * as timers from 'node:timers/promises';\nawait timers.setImmediate();"],
    ['await new Promise((resolve) => setImmediate(resolve));'],
    [
      'declare const page: { waitForTimeout(ms: number): Promise<void> };\nawait page.waitForTimeout(0);',
    ],
    ['declare const held: { close(): void };\nsetTimeout(() => {\n  held.close();\n}, 300);'],
    ['declare const until: (done: () => boolean) => Promise<void>;\nawait until(() => true);'],
    ['declare const run: (resolve: () => void) => void;\nawait new Promise<void>(run);'],
    [
      'await new Promise<void>(({ call }: () => void, resolve: () => void) => {\n  setTimeout(call, 50);\n});',
    ],
    ['await new Promise<void>((resolve) => setTimeout(() => undefined, 50, resolve));'],
    [
      'declare const ready: boolean;\nawait new Promise<void>((resolve) => {\n  if (ready) resolve();\n});',
    ],
    ["import { setTimeout } from 'node:timers';\nsetTimeout(() => undefined, 50);"],
  ])('leaves a turn, a timer that acts and a wait for a state alone: %s', async (code) => {
    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  it('takes a wait that is the case itself, said where it stands', async () => {
    const code =
      '// eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a stretch with no request\nawait new Promise((resolve) => setTimeout(resolve, 800));';

    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([]);
  });

  it('leaves the code that is not a spec alone', async () => {
    const code = 'await new Promise((resolve) => setTimeout(resolve, 50));';

    expect(await flagsOf(ENGINE, code)).toEqual([]);
    expect(await flagsOf(E2E_HELPER, code)).toEqual([]);
  });
});

describe('a folder of a fixed name in the system’s temporary folder (#371)', () => {
  it.each([
    [
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = join(tmpdir(), 'scia-captures');",
    ],
    [
      "import os from 'node:os';\nimport path from 'node:path';\nexport const f = path.join(os.tmpdir(), 'scia');",
    ],
    [
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = join(tmpdir(), `scia-captures`);",
    ],
    [
      "import { tmpdir } from 'node:os';\nimport { resolve } from 'node:path';\nexport const f = resolve(tmpdir(), 'scia', 'runs');",
    ],
  ])('flags %s', async (code) => {
    expect(await flagsOf(ENGINE, code)).toEqual([TEMP_FOLDER]);
  });

  it('flags it in every kind of file', async () => {
    const code =
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = join(tmpdir(), 'scia');";

    expect(await flagsOf(ENGINE_SPEC, code)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(E2E_HELPER, code)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(SCRIPT, code)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(SCRIPT_SPEC, code)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(CORE, code)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(COMPONENT, code)).toEqual([TEMP_FOLDER]);
  });

  it.each([
    [
      "import { mkdtempSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = mkdtempSync(join(tmpdir(), 'scia-test-'));",
    ],
    [
      "import { mkdtemp } from 'node:fs/promises';\nimport os from 'node:os';\nimport path from 'node:path';\nexport const f = await mkdtemp(path.join(os.tmpdir(), 'scia-'));",
    ],
    [
      "import fs from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = fs.mkdtempSync(join(tmpdir(), 'scia-'));",
    ],
    [
      "import fsp from 'node:fs/promises';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = await fsp.mkdtemp(join(tmpdir(), 'scia-'));",
    ],
    ["import { tmpdir } from 'node:os';\nexport const f = tmpdir();"],
  ])('leaves a folder made whole by `mkdtemp` alone: %s', async (code) => {
    expect(await flagsOf(ENGINE, code)).toEqual([]);
  });

  it('leaves a name built with a value to the review: the rule is the literal name', async () => {
    const code =
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = (id: string) => join(tmpdir(), `scia-${id}`);";

    expect(await flagsOf(ENGINE, code)).toEqual([]);
  });

  it('flags a prefix built apart from its mkdtemp, and leaves a name in a constant to the review (#400)', async () => {
    const apart =
      "import { mkdtempSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nconst prefix = join(tmpdir(), 'scia-');\nexport const f = mkdtempSync(prefix);";
    const held =
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nconst NAME = 'scia';\nexport const f = join(tmpdir(), NAME);";
    const templated = "import { tmpdir } from 'node:os';\nexport const f = `${tmpdir()}/scia`;";

    expect(await flagsOf(ENGINE, apart)).toEqual([TEMP_FOLDER]);
    expect(await flagsOf(ENGINE, held)).toEqual([]);
    expect(await flagsOf(ENGINE, templated)).toEqual([]);
  });
});

describe('an error in the words of the system, in main (#829)', () => {
  it.each([
    ['export const f = (error: unknown) => ({ error: String(error) });'],
    ['export const f = (error: Error) => ({ error: error.message });'],
    ['export const f = (error: Error) => error.stack;'],
  ])('flags %s', async (code) => {
    expect(await flagsOf(MAIN, code)).toEqual([ERROR_WRITTEN]);
    expect(await flagsOf(MAIN_ENGINE, code)).toEqual([ERROR_WRITTEN]);
  });

  it('leaves the specs, the engine, whose own function says an error, and the function itself', async () => {
    const code = 'export const f = (error: unknown) => String(error);';

    expect(await flagsOf(MAIN_SPEC, code)).toEqual([]);
    expect(await flagsOf(ENGINE, code)).toEqual([]);
    expect(await flagsOf('apps/desktop/src/engine/failure-code.ts', code)).toEqual([]);
  });

  it('keeps main off a folder of a fixed name', async () => {
    const code =
      "import { tmpdir } from 'node:os';\nimport { join } from 'node:path';\nexport const f = join(tmpdir(), 'scia');";

    expect(await flagsOf(MAIN, code)).toEqual([TEMP_FOLDER]);
  });
});

describe('each group of files keeps every rule that is its own', () => {
  it('keeps the domain off the wall clock beside the temporary folder', async () => {
    expect(await flagsOf(CORE, 'export const now = () => Date.now();')).toEqual([WALL_CLOCK]);
  });

  it('flags a raw colour and `toFixed` on one line of a component', async () => {
    const code = 'export const a = (n: number) => `${n.toFixed(1)} #fff`;';

    expect(await flagsOf(COMPONENT, code)).toEqual([TO_FIXED, RAW_COLOUR]);
  });
});
