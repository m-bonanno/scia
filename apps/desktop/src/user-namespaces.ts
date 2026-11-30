import { execFile } from 'node:child_process';

// `unshare -Ur true` answers in milliseconds where it answers at all.
const PROBE_LIMIT_MS = 2_000;

// Whether the system refuses the unprivileged user namespaces Chromium's sandbox needs, asked as
// electron-builder's AppRun asks it before it adds --no-sandbox (engine/sandbox-guard.ts): a probe
// that fails, is missing or does not answer is a refusal. Its environment is PATH alone, which finds
// `unshare`; nothing else of main's reaches it.
export function namespacesRefused({
  command = 'unshare',
  args = ['-Ur', 'true'],
  limitMs = PROBE_LIMIT_MS,
}: {
  command?: string;
  args?: readonly string[];
  limitMs?: number;
} = {}): Promise<boolean> {
  const env = process.env.PATH === undefined ? {} : { PATH: process.env.PATH };
  return new Promise((answer) => {
    execFile(command, [...args], { timeout: limitMs, env }, (error) => {
      answer(error !== null);
    });
  });
}
