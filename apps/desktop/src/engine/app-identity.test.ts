import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_ID, windowsAppId } from './app-identity.ts';

// electron-builder reads its own file and cannot import this constant: the two are kept equal
// by this spec, since Windows drops, without a word, the notifications of a packaged app whose id
// differs from its installer's.
const builderConfig = readFileSync(
  join(import.meta.dirname, '..', '..', 'electron-builder.yml'),
  'utf8',
);

describe('the app’s identity', () => {
  it('is the same for the installer and for the installed app', () => {
    expect(/^appId:\s*(\S+)\s*$/m.exec(builderConfig)?.[1]).toBe(APP_ID);
  });

  it('is the installed app’s for a packaged run, and one of its own otherwise (#199)', () => {
    expect(windowsAppId({ packaged: true })).toBe('app.scia.desktop');
    expect(windowsAppId({ packaged: false })).toBe('app.scia.desktop.dev');
  });

  // A one-click install for the user goes to Programs\<the package's name>, and the workspace's
  // name, @scia/desktop, made it @sciadesktop (#78).
  it('installs into a folder named after the product', () => {
    const productName = /^productName:\s*(\S+)\s*$/m.exec(builderConfig)?.[1];
    const packageName = /^extraMetadata:\s*\n\s+name:\s*(\S+)\s*$/m.exec(builderConfig)?.[1];

    expect(productName).toBe('Scia');
    expect(packageName).toBe(productName?.toLowerCase());
  });

  // electron-builder writes the package's description as the comment of the desktop's and the Start
  // menu's shortcuts, which Windows shows as their tooltip.
  it('says what Scia is, on Windows’ shortcuts, in the words of the vision (#569)', () => {
    const root = join(import.meta.dirname, '..', '..', '..', '..');
    const vision = readFileSync(join(root, 'docs', 'product', 'vision.md'), 'utf8');
    const { description } = JSON.parse(
      readFileSync(join(root, 'apps', 'desktop', 'package.json'), 'utf8'),
    ) as { readonly description: string };

    expect(vision).toContain(`Scia is ${description.replace(/^A/, 'a')}`);
  });
});
