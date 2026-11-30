import { spawn } from 'node:child_process';

// Starts a program that outlives this process: in a session of its own, with nothing of main's
// standard streams, and not waited for. The waiter of engine/relaunch.ts is one; it inherits main's
// environment, as the Scia app.relaunch starts would.
export function startDetached(command: string, args: readonly string[]): void {
  spawn(command, [...args], { detached: true, stdio: 'ignore' }).unref();
}
