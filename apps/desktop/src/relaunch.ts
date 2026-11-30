import { spawn } from 'node:child_process';

// Starts a program that outlives this process: in a session of its own, with nothing of main's
// standard streams, and not waited for. The waiter of engine/relaunch.ts is one; it inherits main's
// environment, as the Scia app.relaunch starts would. Answers whether it started: Node says a start
// that failed only on a later turn, as an `error` event, by which time Scia has quit — but leaves
// the child with no pid at once (#424).
export function startDetached(command: string, args: readonly string[]): boolean {
  const child = spawn(command, [...args], { detached: true, stdio: 'ignore' });
  // Heard, so that a failure is never an uncaught exception in main; said by the answer below.
  child.on('error', () => undefined);
  child.unref();
  return child.pid !== undefined;
}
