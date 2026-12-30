import { describe, expect, it } from 'vitest';
import {
  canRetryMagnet,
  hashOfMagnet,
  isUnderMagnetFolder,
  MagnetFailure,
  magnetFolders,
} from './magnet.ts';

describe('canRetryMagnet', () => {
  it.each([MagnetFailure.Invalid, MagnetFailure.TooLarge, MagnetFailure.Unreadable])(
    'is false for %s, which the same magnet meets again',
    (failure) => {
      expect(canRetryMagnet(failure)).toBe(false);
    },
  );

  it('is true for what time or the person can heal, and for a cause that was not kept', () => {
    expect(canRetryMagnet(MagnetFailure.Failed)).toBe(true);
    expect(canRetryMagnet(MagnetFailure.Limit)).toBe(true);
    expect(canRetryMagnet(MagnetFailure.NeedsService)).toBe(true);
    expect(canRetryMagnet(MagnetFailure.TorrentLost)).toBe(true);
    expect(canRetryMagnet(null)).toBe(true);
  });
});

describe('hashOfMagnet', () => {
  it('reads the hash of the torrent wherever it stands, in lower case', () => {
    expect(hashOfMagnet(`magnet:?dn=x&xt=urn:btih:${'A'.repeat(40)}&tr=y`)).toBe('a'.repeat(40));
  });

  it('gives one hash however the magnet writes it, in 40 digits or in 32 letters', () => {
    const hash = '842783e3005495d5d1637f5364b59343c7844707';
    const letters = 'QQTYHYYAKSK5LULDP5JWJNMTIPDYIRYH';

    expect(hashOfMagnet(`magnet:?xt=urn:btih:${letters}`)).toBe(hash);
    expect(hashOfMagnet(`magnet:?xt=urn:btih:${letters.toLowerCase()}`)).toBe(hash);
    expect(hashOfMagnet(`magnet:?xt=urn:btih:${'A'.repeat(32)}`)).toBe('0'.repeat(40));
  });

  it('gives the magnet itself when it names no hash', () => {
    expect(hashOfMagnet('magnet:?dn=x')).toBe('magnet:?dn=x');
  });
});

describe('isUnderMagnetFolder', () => {
  it("tells the torrent's own folder, which holds every file, from the folders inside it", () => {
    expect(isUnderMagnetFolder('Sintel', [['Sintel'], ['Sintel', 'Subtitles']])).toBe(true);
  });

  it('reads both names as the disk will', () => {
    expect(isUnderMagnetFolder('Holiday: films ', [['Holiday_ films']])).toBe(true);
  });

  it('leaves alone a folder of that name that holds only some of the files', () => {
    expect(isUnderMagnetFolder('Sintel', [[], ['Sintel']])).toBe(false);
  });

  it('leaves alone a folder of another name, though every file is under it', () => {
    expect(isUnderMagnetFolder('Season 1', [['Disc 1'], ['Disc 1', 'Extras']])).toBe(false);
  });
});

describe('magnetFolders', () => {
  it("puts a file in the magnet's folder, then in the folders the magnet has", () => {
    expect(magnetFolders('Season 1', ['Disc 2', 'Extras'])).toEqual([
      'Season 1',
      'Disc 2',
      'Extras',
    ]);
    expect(magnetFolders('ubuntu-24.04.iso', [])).toEqual(['ubuntu-24.04.iso']);
  });

  it("climbs out of the magnet's folder through no name: a step back, a slash, a drive", () => {
    expect(magnetFolders('..', ['..', '.', 'a/../b', 'C:\\Windows'])).toEqual([
      'download',
      'download',
      'download',
      'a_.._b',
      'C__Windows',
    ]);
  });

  it('names no device and keeps no character a disk refuses', () => {
    expect(magnetFolders('CON', ['nul', 'what?', 'end. '])).toEqual([
      '_CON',
      '_nul',
      'what_',
      'end',
    ]);
  });
});
