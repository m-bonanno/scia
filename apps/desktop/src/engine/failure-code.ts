import { cleaned } from './cleaned.ts';

// Why a file of the profile was not written, as main's log says it: the system's code (EPERM,
// ENOSPC). Never the error's message, which names the file by its whole path, the person's account
// with it (#307).
export function failureCode(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.name : 'unknown';
}

// Any other error, as main's log says it (#829): the first line of what it says — electron-updater
// puts an answer's headers and body after it — with what a person would not paste in public taken
// out: the path of a file, and the account in it, a link, a key.
export function errorLine(error: unknown): string {
  return cleaned(String(error).split('\n', 1)[0] ?? '');
}
