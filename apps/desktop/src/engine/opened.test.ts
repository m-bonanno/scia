import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { argumentsAfter, finishWithOpened, openedIn, optionsIn } from './opened.ts';

const folder = resolve('downloads');
const film = resolve(folder, 'Holiday films.torrent');
const magnet = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=a.torrent';
const paths = (args: readonly string[]) =>
  openedIn(args, folder).map((opened) => ('path' in opened ? opened.path : opened.magnet));

describe('what Scia was started with for it to open (#598, #777)', () => {
  it('finds them among the switches, by their path, whole or from the folder, or their address', () => {
    const song = resolve(folder, 'Song #1.TORRENT');

    expect(
      openedIn(['--port=0', film, 'notes.torrent', pathToFileURL(song).href, '.'], folder),
    ).toEqual([{ path: film }, { path: resolve(folder, 'notes.torrent') }, { path: song }]);
  });

  it('takes nothing else: a switch, another kind of file, an address that is not a file of the disk', () => {
    expect(
      openedIn(
        [
          '--user-data-dir=/tmp/a.torrent',
          '-x.torrent',
          resolve(folder, 'film.mkv'),
          'https://tracker.example/a.torrent',
          'magnetic.txt',
          'file://%ZZ/a.torrent',
          '',
        ],
        folder,
      ),
    ).toEqual([]);
  });

  it('finds a magnet, whole, whatever it holds', () => {
    expect(openedIn(['--', film, magnet, 'MAGNET:?dn=nothing'], folder)).toEqual([
      { path: film },
      { magnet },
      { magnet: 'MAGNET:?dn=nothing' },
    ]);
  });

  // A quote in a magnet, which a web page writes, makes several arguments of it.
  it('takes no path after a magnet', () => {
    expect(openedIn(['--', magnet, film, String.raw`\\host\share\a.torrent`], folder)).toEqual([
      { magnet },
    ]);
  });

  // A web page writes the magnet: what follows it on the command line is no option of Scia's.
  it('reads no option after a magnet, nor after the end of the options', () => {
    expect(optionsIn(['--port=0', magnet, '--alldebrid-api=http://127.0.0.1:1'])).toEqual([
      '--port=0',
    ]);
    expect(optionsIn(['--port=0', '--', '--bunkr=x'])).toEqual(['--port=0']);
    expect(optionsIn(['--port=0', film, '--bunkr=x'])).toEqual(['--port=0', film, '--bunkr=x']);
  });

  it('leaves its options alone to a start that follows, with nothing to open', () => {
    const args = [
      '--port=0',
      film,
      '--user-data-dir=/tmp/a.torrent',
      '--',
      magnet,
      '--gpu-launcher=calc',
      'photo.jpg',
    ];

    expect(argumentsAfter(args, folder, [])).toEqual([
      '--port=0',
      '--user-data-dir=/tmp/a.torrent',
    ]);
  });

  it('hands on what is still to be opened past the end of the options, where it is found again', () => {
    const args = argumentsAfter(['--port=0', magnet], folder, [{ magnet }, { path: film }]);

    expect(args).toEqual(['--port=0', '--', film, magnet]);
    expect(paths(args)).toEqual([film, magnet]);
    expect(optionsIn(args)).toEqual(['--port=0']);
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
