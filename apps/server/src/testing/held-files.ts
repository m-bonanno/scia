import type * as FsPromises from 'node:fs/promises';

// A file another program holds for a moment, as Windows answers for it (#634): a rename of a path
// named here is refused while its answer is true. Linux refuses none, and what holds a file just
// written, an antivirus or the indexer, cannot be made to by a spec on either.
const answers = new Map<string, () => boolean | Promise<boolean>>();

// How many times the path was asked to be renamed, once `whileHeld` named it.
export function holdFile(
  path: string,
  whileHeld: (tries: number) => boolean | Promise<boolean>,
): () => number {
  let tries = 0;
  answers.set(path, () => whileHeld((tries += 1)));
  return () => tries;
}

export function letFilesGo(): void {
  answers.clear();
}

// For a spec's `vi.mock('node:fs/promises', …)`.
export function refusingHeld(real: typeof FsPromises): typeof FsPromises {
  return {
    ...real,
    rename: async (from, to) => {
      if ((await answers.get(String(from))?.()) === true) {
        throw Object.assign(new Error('The file is held by another program.'), { code: 'EBUSY' });
      }
      await real.rename(from, to);
    },
  };
}
