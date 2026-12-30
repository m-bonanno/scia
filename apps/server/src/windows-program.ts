import { join } from 'node:path';

export interface WindowsProgram {
  readonly file: string;
  readonly env: { readonly SystemRoot: string };
}

// One of Windows' own programs: by its full path, and with an environment built from nothing, as the
// engine's has no PATH and holds the API's token. None where Windows does not say its own folder: a
// bare name would be looked for in the engine's first (#267).
export function windowsProgram(name: string): WindowsProgram | undefined {
  const { SystemRoot } = process.env;
  if (SystemRoot === undefined) return undefined;
  return { file: join(SystemRoot, 'System32', name), env: { SystemRoot } };
}
