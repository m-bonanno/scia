import { placesOf } from '@scia/core';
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
// out: the path of a file, and the account in it, a link, a key. Its code is said again where it left
// with a path: a spawn's stands after it.
export function errorLine(error: unknown): string {
  const line = cleaned(String(error).split('\n', 1)[0] ?? '');
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return typeof code === 'string' && !line.includes(code) ? `${line} (${code})` : line;
}

// An error of main's that nobody caught. electron-log, left to it, writes its message and its stack
// whole, which name files by their whole path (#829).
export function uncaughtDetails(error: Error): { error: string; at: string[] } {
  return { error: errorLine(error), at: placesOf(error.stack ?? '') };
}
