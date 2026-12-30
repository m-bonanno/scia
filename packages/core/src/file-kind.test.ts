import { describe, expect, it } from 'vitest';
import {
  capturableMediaKind,
  FileKind,
  fileKindOfName,
  MIN_MEDIA_BYTES,
  withExtensionOf,
} from './file-kind.ts';
import { sanitizeFileName } from './file-name.ts';

// A name a host chooses (#383). Read again from each character of the run, it takes seconds; read
// once, a few milliseconds.
const LONG_RUN = 100_000;
const BOUND_MS = 1000;

describe('withExtensionOf', () => {
  it('gives a name with no extension the one of its type', () => {
    expect(withExtensionOf('8231', 'application/pdf')).toBe('8231.pdf');
    expect(withExtensionOf('download', 'IMAGE/PNG; charset=binary')).toBe('download.png');
    expect(withExtensionOf('Tools 2.1', 'application/zip')).toBe('Tools 2.1.zip');
    expect(withExtensionOf('Notes of Mr. Smith', 'application/pdf')).toBe('Notes of Mr. Smith.pdf');
  });

  it('puts it in the place of the script of a server, which is never the file', () => {
    expect(withExtensionOf('download.php', 'application/zip')).toBe('download.zip');
    expect(withExtensionOf('GetFile.ASHX', 'video/mp4')).toBe('GetFile.mp4');
    expect(withExtensionOf('report.pdf.php', 'application/pdf')).toBe('report.pdf');
    expect(withExtensionOf('index.php', 'application/octet-stream')).toBe('index.php');
  });

  it('leaves a name that has its own, whatever the type says', () => {
    for (const name of [
      'photo.jpeg',
      'notes.md',
      'film.part.001',
      'archive.tar.gz',
      'setup.exe',
      'x.streamDeckPlugin',
    ]) {
      expect(withExtensionOf(name, 'application/pdf'), name).toBe(name);
    }
  });

  it('adds nothing for a type that says nothing of the file', () => {
    for (const type of [
      null,
      '',
      'application/octet-stream',
      'text/plain',
      'text/html',
      'constructor',
    ]) {
      expect(withExtensionOf('LICENSE', type), String(type)).toBe('LICENSE');
    }
  });

  it('gives no name the extension of a program, which its host has to write itself', () => {
    for (const type of ['application/x-msdownload', 'application/javascript', 'application/hta']) {
      expect(withExtensionOf('setup', type), type).toBe('setup');
    }
  });

  it('keeps a long name within what a disk takes', () => {
    const name = withExtensionOf(sanitizeFileName('x'.repeat(300)), 'application/pdf');
    expect(name.endsWith('.pdf')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(200);
  });
});

describe('fileKindOfName', () => {
  it('tells the kind from the extension, whatever its case', () => {
    expect(fileKindOfName('Film.MKV')).toBe(FileKind.Video);
    expect(fileKindOfName('song.flac')).toBe(FileKind.Audio);
    expect(fileKindOfName('setup.exe')).toBe(FileKind.Program);
    expect(fileKindOfName('backup.tar.gz')).toBe(FileKind.Archive);
    expect(fileKindOfName('manual.pdf')).toBe(FileKind.Document);
    expect(fileKindOfName('photo.webp')).toBe(FileKind.Image);
  });

  it('counts as a program what a system runs, installs or lets change it at a press', () => {
    const extensions = [
      // Windows: programs and what is run as one
      ...['exe', 'com', 'scr', 'pif', 'cpl', 'msc'],
      // Windows: scripts, by its own hosts
      ...['bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta'],
      // Windows: installers and packages
      ...['msi', 'msp', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller'],
      // Windows: a shortcut runs what it points at, a registry file changes the system
      ...['lnk', 'url', 'scf', 'reg', 'inf'],
      // Windows: what a program of its own opens and runs code from
      ...['chm', 'application', 'appref-ms', 'msu', 'diagcab', 'wsc', 'sct', 'xll'],
      // Other systems, and what runs wherever its runtime is
      ...['sh', 'deb', 'rpm', 'appimage', 'apk', 'dmg', 'pkg', 'jar'],
    ];

    for (const extension of extensions) {
      expect(fileKindOfName(`file.${extension}`), extension).toBe(FileKind.Program);
    }
  });

  it('reads the kind as the system does: from the last extension, whatever stands before it', () => {
    expect(fileKindOfName('setup.tar.exe')).toBe(FileKind.Program);
    expect(fileKindOfName('holiday.jpg.scr')).toBe(FileKind.Program);
    expect(fileKindOfName('.cmd')).toBe(FileKind.Program);
    expect(fileKindOfName('SETUP.EXE')).toBe(FileKind.Program);
    // Windows drops the dots and spaces a name ends with before it reads the extension.
    expect(fileKindOfName('setup.exe. .')).toBe(FileKind.Program);
    expect(fileKindOfName('backup.tar.xz')).toBe(FileKind.Archive);
    expect(fileKindOfName('a-very-long-extension.exeexeexeexe')).toBe(FileKind.Other);
  });

  it('reads a long run of spaces inside a name once, not again from each of them', () => {
    const started = Date.now();
    expect(fileKindOfName(`a${' '.repeat(LONG_RUN)}x`)).toBe(FileKind.Other);
    expect(Date.now() - started).toBeLessThan(BOUND_MS);
  });

  it('answers "other" for what it does not know', () => {
    expect(fileKindOfName('README')).toBe(FileKind.Other);
    expect(fileKindOfName('data.xyz')).toBe(FileKind.Other);
  });
});

describe('capturableMediaKind', () => {
  const big = MIN_MEDIA_BYTES * 10;

  it('offers a whole video or audio file by its content type', () => {
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/v?id=1',
        contentType: 'video/mp4',
        contentLength: big,
      }),
    ).toBe(FileKind.Video);
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/a',
        contentType: 'audio/mpeg; charset=binary',
        contentLength: null,
      }),
    ).toBe(FileKind.Audio);
  });

  it('falls back to the extension when the host does not say what it serves', () => {
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/film.mkv?x=1',
        contentType: 'application/octet-stream',
        contentLength: big,
      }),
    ).toBe(FileKind.Video);
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/app.exe',
        contentType: null,
        contentLength: big,
      }),
    ).toBeUndefined();
  });

  it('leaves out interface sounds and previews', () => {
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/click.mp3',
        contentType: 'audio/mpeg',
        contentLength: 2048,
      }),
    ).toBeUndefined();
  });

  it('leaves out the playlists and the fragments of an adaptive stream', () => {
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/master.m3u8',
        contentType: 'application/vnd.apple.mpegurl',
        contentLength: null,
      }),
    ).toBeUndefined();
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/seg-12.ts',
        contentType: 'video/mp2t',
        contentLength: big,
      }),
    ).toBeUndefined();
    expect(
      capturableMediaKind({
        url: 'https://cdn.test/chunk-3.m4s',
        contentType: 'video/mp4',
        contentLength: big,
      }),
    ).toBeUndefined();
  });

  it('leaves out a fragment served as an mp4, by the hls in its name or in the one its host gives', () => {
    const mp4 = (name: string, givenName?: string) =>
      capturableMediaKind({
        url: `https://cdn.test/${name}?e=1`,
        contentType: 'video/mp4',
        contentLength: big,
        givenName,
      });

    expect(mp4('output_hls_720p_00001.mp4')).toBeUndefined();
    expect(mp4('1704988851446', 'output_hls_720p_00001.mp4')).toBeUndefined();
    expect(mp4('1704988851446', 'film.mp4')).toBe(FileKind.Video);
    expect(mp4('highlsummer.mp4')).toBe(FileKind.Video);
  });

  it('ignores what is not media', () => {
    expect(
      capturableMediaKind({
        url: 'https://site.test/app.js',
        contentType: 'text/javascript',
        contentLength: big,
      }),
    ).toBeUndefined();
  });
});
