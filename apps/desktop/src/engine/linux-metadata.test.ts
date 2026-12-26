import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_ID } from './app-identity.ts';

// What a software centre shows for the .deb (#434): electron-builder writes the control file from
// electron-builder.yml, and the centre reads the AppStream metainfo the .deb installs. Neither can
// import the other, so the words are written twice and held equal here.
const desktopDir = join(import.meta.dirname, '..', '..');
const builderConfig = readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8');
const metainfoPath = join(desktopDir, 'build', 'linux', `${APP_ID}.metainfo.xml`);
const metainfo = readFileSync(metainfoPath, 'utf8');
const desktopPackage = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')) as {
  readonly author?: string;
  readonly license?: string;
  readonly homepage?: string;
};

const section = (name: string): string =>
  new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)*)`, 'm').exec(builderConfig)?.[1] ?? '';
const field = (block: string, name: string): string | undefined =>
  new RegExp(`^[ \\t]+${name}:[ \\t]*(.+?)[ \\t]*$`, 'm')
    .exec(block)?.[1]
    ?.replace(/^'(.*)'$/, '$1');
const element = (name: string): string | undefined =>
  new RegExp(`<${name}(?: [^>]*)?>([\\s\\S]*?)</${name}>`).exec(metainfo)?.[1]?.trim();

const linux = section('linux');
const deb = section('deb');
const synopsis = field(linux, 'synopsis');
const description = field(linux, 'description');

// electron-builder's `smarten` turns straight quotes into curly ones, and COSMIC drew an em dash
// as `??` (#434): printable ASCII only, and no quote.
const PLAIN = /^[\x20-\x7e]+$/;

describe('what a software centre shows for Scia on Linux', () => {
  it('gives the .deb a synopsis and a description for a person, in plain characters', () => {
    expect(synopsis).toBe('A download manager: any link, over several connections, resumable');
    expect(description).toBeDefined();
    for (const words of [synopsis, description]) {
      expect(words).toMatch(PLAIN);
      expect(words).not.toMatch(/['"]/);
    }
  });

  // fpm indents every line after the first, and electron-builder's own join adds a space more:
  // the .deb is given the description again, joined by a plain newline (#434).
  it('hands fpm the description with no space before its second line', () => {
    const given = /^\s+- "--description=(.+)"$/m.exec(deb)?.[1];

    // YAML's escape for a newline, which fpm reads as one.
    const newline = String.raw`\n`;

    expect(given).toBe([synopsis, description].join(newline));
  });

  it('files the .deb under a Debian section', () => {
    expect(field(deb, 'packageCategory')).toBe('net');
  });

  it('installs the metainfo the software centre reads', () => {
    expect(field(deb, 'fpm')).toBeUndefined();
    expect(deb).toContain(
      `- build/linux/${APP_ID}.metainfo.xml=/usr/share/metainfo/${APP_ID}.metainfo.xml`,
    );
  });

  // The one entry that names a type of file: Scia's own, in the menu, would sort before other
  // programs' and be taken as theirs (docs/adr/0033).
  it('offers Scia for .torrent files by an entry of its own, out of the menu and last by its name', () => {
    const name = 'zz-scia-torrent.desktop';
    const entry = readFileSync(join(desktopDir, 'build', 'linux', name), 'utf8');

    expect(deb).toContain(`- build/linux/${name}=/usr/share/applications/${name}`);
    expect(entry).toMatch(/^MimeType=application\/x-bittorrent;$/m);
    expect(entry).toMatch(/^NoDisplay=true$/m);
    expect(builderConfig).not.toMatch(/^\s*(mimeTypes|fileAssociations|MimeType):/m);
  });

  it('says in the metainfo what the control file says', () => {
    expect(element('id')).toBe(APP_ID);
    expect(element('name')).toBe('Scia');
    expect(element('summary')).toBe(synopsis);
    expect(element('description')).toBe(`<p>${description}</p>`);
    expect(element('category')).toBe(field(linux, 'category'));
  });

  it('names the package and launches the desktop entry the .deb installs', () => {
    const executableName = /^extraMetadata:\s*\n\s+name:\s*(\S+)\s*$/m.exec(builderConfig)?.[1];

    expect(builderConfig).not.toMatch(/syncDesktopName/);
    expect(element('launchable')).toBe(`${executableName}.desktop`);
    expect(element('pkgname')).toBe(executableName);
    // The icon the .deb installs in hicolor, by the desktop entry's name; and an app, not a library.
    expect(element('icon')).toBe(executableName);
    expect(/<component type="([^"]+)">/.exec(metainfo)?.[1]).toBe('desktop-application');
  });

  it('names one developer, the one the packages name', () => {
    const developer = /<developer id="[^"]+">\s*<name>([^<]+)<\/name>/.exec(metainfo)?.[1];

    expect(developer).toBe('Matteo Bonanno');
    expect(desktopPackage.author).toBe(developer);
    expect(field(linux, 'maintainer')).toBe(developer);
    expect(/^copyright:\s*(.+)$/m.exec(builderConfig)?.[1]).toBe(`Copyright © 2026 ${developer}`);
    expect(desktopPackage.license).toBe('MIT');
    expect(element('project_license')).toBe('MIT');
  });

  // Where a software centre sends a person to read about Scia and to report a bug.
  it("links the package's homepage and its issues", () => {
    const url = (type: string) =>
      new RegExp(`<url type="${type}">([^<]+)</url>`).exec(metainfo)?.[1];

    expect(desktopPackage.homepage).toBe('https://github.com/m-bonanno/scia');
    expect(url('homepage')).toBe(desktopPackage.homepage);
    expect(url('bugtracker')).toBe(`${desktopPackage.homepage!}/issues`);
  });
});
