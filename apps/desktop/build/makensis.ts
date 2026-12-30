import { createRequire } from 'node:module';

export interface MakeNsis {
  readonly path: string;
  readonly env?: Record<string, string>;
}

// The makensis electron-builder packs the installer with, at the version and checksum it pins:
// fetched once into its cache, as `npm run dist` does.
export function makensis(): Promise<MakeNsis> {
  const builder = createRequire(createRequire(import.meta.url).resolve('electron-builder'));
  const toolsets = builder('app-builder-lib/out/toolsets/windows.js') as {
    getMakeNsisPath: (nsis?: string, custom?: unknown) => Promise<MakeNsis>;
  };
  return toolsets.getMakeNsisPath(undefined, undefined);
}

// Before the integration specs, in Vitest's own process: a spec is behind the network guard, and
// could not fetch it (#847). One not fetched stops the installer's spec alone.
export async function setup(): Promise<void> {
  if (process.platform !== 'win32') return;
  try {
    await makensis();
  } catch (error) {
    console.warn('makensis, which the spec of the installer needs, was not fetched:', error);
  }
}
