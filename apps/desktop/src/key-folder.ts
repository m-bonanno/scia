import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { renameWhenFree } from '@scia/core';
import type { KeyFiles } from './engine/key-vault.ts';

// The sealed keys, one small file each in a folder of the profile.
export class KeyFolder implements KeyFiles {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  readonly read = async (name: string): Promise<Uint8Array | undefined> => {
    try {
      return await readFile(this.#path(name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  };

  readonly write = async (name: string, kept: Uint8Array): Promise<void> => {
    await mkdir(this.#directory, { recursive: true });
    const temporary = this.#temporary(name);
    try {
      await writeFile(temporary, kept, { mode: 0o600 });
      await renameWhenFree(() => rename(temporary, this.#path(name)), sleep);
    } catch (error) {
      // A sealed key is not left behind under another name.
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  };

  readonly remove = async (name: string): Promise<void> => {
    await rm(this.#path(name), { force: true });
    await rm(this.#temporary(name), { force: true });
  };

  #path(name: string): string {
    return join(this.#directory, `${name}.key`);
  }

  #temporary(name: string): string {
    return `${this.#path(name)}.tmp`;
  }
}
