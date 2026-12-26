import { open, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describeFailure, type Logger } from './logger.ts';
import { makeFolder } from './make-folder.ts';

const EXTENSION = '.torrent';

// The .torrent files of the magnets in the list (#597), each by its hash, kept until its row
// leaves: Retry sends it again. Beside the state and not in it, which is written whole at every
// change. One thing at a time, in the order asked: a file added again just after its row was
// removed is not taken off with it.
export class TorrentFiles {
  readonly #folder: string;
  readonly #logger: Logger;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(folder: string, logger: Logger) {
    this.#folder = folder;
    this.#logger = logger;
  }

  #pathOf(hash: string): string {
    return join(this.#folder, `${hash}${EXTENSION}`);
  }

  #next<T>(act: () => Promise<T>): Promise<T> {
    const done = this.#turn.then(act, act);
    this.#turn = done.catch(() => undefined);
    return done;
  }

  // On the disk before the row that needs it is in the state.
  keep(hash: string, bytes: Uint8Array): Promise<void> {
    return this.#next(async () => {
      await makeFolder(this.#folder);
      const file = await open(this.#pathOf(hash), 'w');
      try {
        await file.writeFile(bytes);
        await file.datasync();
      } finally {
        await file.close();
      }
    });
  }

  read(hash: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.#next(() => readFile(this.#pathOf(hash)));
  }

  // One that cannot be taken off now is taken off at the next start.
  async remove(hashes: readonly string[]): Promise<void> {
    await this.#next(async () => {
      for (const hash of hashes) {
        await rm(this.#pathOf(hash), { force: true }).catch((error: unknown) => {
          this.#logger.warn('torrent_not_removed', { error: describeFailure(error) });
        });
      }
    });
  }

  // At a start: the files no row of the state names, left by an engine that ended before it had
  // taken them off.
  async sweep(kept: ReadonlySet<string>): Promise<void> {
    const names = await readdir(this.#folder).catch(() => []);
    await this.remove(
      names
        .filter((name) => name.endsWith(EXTENSION))
        .map((name) => name.slice(0, -EXTENSION.length))
        .filter((hash) => !kept.has(hash)),
    );
  }

  async close(): Promise<void> {
    await this.#turn;
  }
}
