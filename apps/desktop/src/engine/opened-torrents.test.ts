import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { finishWithOpened, torrentsIn, withoutTorrents } from './opened-torrents.ts';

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

describe('a quit with an update to install (#598)', () => {
  const quitting = async (
    during: 'nothing opened' | 'one opened before' | 'one opened meanwhile',
  ) => {
    const installed: boolean[] = [];
    let opened = during === 'one opened before';
    const owed = await finishWithOpened(
      true,
      () => opened,
      async (install) => {
        installed.push(install);
        opened ||= during === 'one opened meanwhile';
        return false;
      },
    );
    return { installed, owed };
  };

  it('installs it, and owes no start, with no file opened during it', async () => {
    expect(await quitting('nothing opened')).toEqual({ installed: [true], owed: false });
  });

  // Its installer would end the Scia started with the file.
  it('installs nothing and owes a start for a file opened during it', async () => {
    expect(await quitting('one opened before')).toEqual({ installed: [false], owed: true });
  });

  it('owes a start for a file opened while it was being installed', async () => {
    expect(await quitting('one opened meanwhile')).toEqual({ installed: [true], owed: true });
  });
});
