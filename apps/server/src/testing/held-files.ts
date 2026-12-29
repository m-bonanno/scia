import type * as FsPromises from 'node:fs/promises';

// A file another program holds for a moment, as Windows answers for it (#634): a rename or a removal
// of a path named here is refused while its answer is true. Linux refuses none, and what holds a file just
// written, an antivirus or the indexer, cannot be made to by a spec on either.
type Act = 'rename' | 'rm';
const answers = new Map<string, () => boolean | Promise<boolean>>();
const keyOf = (act: Act, path: unknown) => `${act} ${String(path)}`;

// How many times the path was asked for, once `whileHeld` named it.
export function holdFile(
  path: string,
  whileHeld: (tries: number) => boolean | Promise<boolean>,
  from: Act = 'rename',
): () => number {
  let tries = 0;
  answers.set(keyOf(from, path), () => whileHeld((tries += 1)));
  return () => tries;
}

export function letFilesGo(): void {
  answers.clear();
}

// For a spec's `vi.mock('node:fs/promises', …)`.
export function refusingHeld(real: typeof FsPromises): typeof FsPromises {
  const free = async (act: Act, path: unknown) => {
    if ((await answers.get(keyOf(act, path))?.()) === true) {
      throw Object.assign(new Error('The file is held by another program.'), { code: 'EBUSY' });
    }
  };
  return {
    ...real,
    rename: async (from, to) => {
      await free('rename', from);
      await real.rename(from, to);
    },
    rm: async (path, options) => {
      await free('rm', path);
      await real.rm(path, options);
    },
  };
}
