import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { filesIn, noticesOf } from './bundled-notices.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'scia-notices-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// A package with these files, and the path of its code.
function aPackage(folder: string, said: object, files: Readonly<Record<string, string>> = {}) {
  const at = join(root, 'node_modules', ...folder.split('/'));
  mkdirSync(join(at, 'dist'), { recursive: true });
  writeFileSync(join(at, 'package.json'), JSON.stringify(said));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(at, name), text);
  return join(at, 'dist', 'index.js');
}

describe('noticesOf', () => {
  it('gives the licence of each package once, by name, and nothing of the code of Scia', () => {
    const zod = aPackage(
      'zod',
      { name: 'zod', version: '4.0.0', license: 'MIT', homepage: 'https://zod.example' },
      { LICENSE: 'MIT License\nCopyright (c) Zod\n' },
    );
    const base = aPackage(
      '@base-ui/react',
      { name: '@base-ui/react', version: '1.0.0', license: 'Apache-2.0' },
      { 'LICENSE.md': 'Copyright (c) Base', 'NOTICE.txt': 'With thanks', 'README.md': 'Hello' },
    );

    expect(
      noticesOf([zod, join(root, 'src', 'main.ts'), base, zod.replace('index', 'other')]),
    ).toBe(
      [
        '@base-ui/react 1.0.0 (Apache-2.0)',
        '',
        'Copyright (c) Base',
        'With thanks',
        '',
        '-'.repeat(80),
        '',
        'zod 4.0.0 (MIT)',
        'https://zod.example',
        '',
        'MIT License',
        'Copyright (c) Zod',
        '',
      ].join('\n'),
    );
  });

  it('gives both of two versions, one inside another package', () => {
    const outer = aPackage('semver', { name: 'semver', version: '6.0.0' }, { license: 'Old' });
    const inner = aPackage(
      'updater/node_modules/semver',
      { name: 'semver', version: '7.0.0' },
      { LICENSE: 'New' },
    );

    expect(noticesOf([outer, inner])).toMatch(/semver 6\.0\.0\n\nOld[^]*semver 7\.0\.0\n\nNew/);
  });

  it('gives the text of MIT for a package that names it alone, and stops at one whose text it cannot know', () => {
    const said = { name: 'lazy', version: '1.0.0', license: 'MIT', author: { name: 'A. Person' } };
    expect(noticesOf([aPackage('lazy', said)])).toMatch(
      /Copyright \(c\) A\. Person\n\nPermission is hereby granted/,
    );

    for (const license of [undefined, 'Apache-2.0']) {
      const silent = aPackage('silent', { name: 'silent', version: '1.0.0', license });
      expect(() => noticesOf([silent])).toThrow('silent 1.0.0 is bundled with no licence text.');
    }
  });
});

describe('filesIn', () => {
  it('names what is in the outputs, and not what was read and left out', () => {
    const inputs = { 'a.js': { bytesInOutput: 10 }, 'unused.js': { bytesInOutput: 0 } };
    expect(filesIn({ outputs: { 'out.js': { inputs }, 'out.js.map': { inputs: {} } } })).toEqual([
      'a.js',
    ]);
  });
});
