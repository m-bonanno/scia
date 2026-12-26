import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { torrentsIn, withoutTorrents } from './opened-torrents.ts';

const folder = resolve('downloads');
const film = resolve(folder, 'Holiday films.torrent');

describe('the .torrent files Scia was started with (#598)', () => {
  it('finds them among the switches, by their path, whole or from the folder, or their address', () => {
    const song = resolve(folder, 'Song #1.TORRENT');

    expect(
      torrentsIn(['--port=0', film, 'notes.torrent', pathToFileURL(song).href, '.'], folder),
    ).toEqual([film, resolve(folder, 'notes.torrent'), song]);
  });

  it('takes nothing else: a switch, another kind of file, an address that is not a file of the disk', () => {
    expect(
      torrentsIn(
        [
          '--user-data-dir=/tmp/a.torrent',
          '-x.torrent',
          resolve(folder, 'film.mkv'),
          'https://tracker.example/a.torrent',
          'magnet:?dn=a.torrent',
          'file://%ZZ/a.torrent',
          '',
        ],
        folder,
      ),
    ).toEqual([]);
  });

  it('leaves the switches alone to a start that follows', () => {
    const args = ['--port=0', film, pathToFileURL(film).href, '--user-data-dir=/tmp/a.torrent'];

    expect(withoutTorrents(args, folder)).toEqual(['--port=0', '--user-data-dir=/tmp/a.torrent']);
  });
});
