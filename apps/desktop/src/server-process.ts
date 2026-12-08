import { utilityProcess } from 'electron';
import type { ReadyMessage, ShutdownMessage } from '@scia/server';
import { endOfProcess } from './engine/process-end.ts';
import { stopWithin } from './engine/process-stop.ts';
import type { StartedServer } from './engine/server-supervisor.ts';

// Never tuned against a warm start: the first launch after an install is slow (the antivirus
// scans the new files).
const READY_LIMIT_MS = 60_000;
// An engine that does not stop when asked is stopped; one that has not ended this long after its
// kill is no longer waited for. Both, with OUTPUT_END_LIMIT_MS, inside the 15 s the installer gives
// Scia to close (SCIA_CLOSE_LIMIT_MS, build/installer.nsh).
const STOP_LIMIT_MS = 5000;
const EXIT_LIMIT_MS = 5000;
// What the engine wrote before its exit is read within this after it: an output still open then
// is held by a process of the engine's own, and the quit does not wait for it.
const OUTPUT_END_LIMIT_MS = 1000;

export interface ServerLog {
  info(message: string): void;
  warn(message: string, details?: object): void;
}

export interface StartServerOptions {
  readonly entry: string;
  readonly env: Record<string, string>;
  readonly log: ServerLog;
  // What main answers to a message of the engine's that asks something of it — today, the key
  // of a service (engine/key-vault.ts). Undefined for a message that asks nothing; it never
  // rejects.
  readonly answer: (message: unknown) => Promise<unknown>;
}

function isReadyMessage(message: unknown): message is ReadyMessage {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as Partial<ReadyMessage>).type === 'ready' &&
    typeof (message as Partial<ReadyMessage>).port === 'number'
  );
}

export async function startServer(options: StartServerOptions): Promise<StartedServer> {
  const child = utilityProcess.fork(options.entry, [], {
    env: options.env,
    stdio: 'pipe',
    serviceName: 'Scia engine',
  });
  child.stdout?.on('data', (chunk: Buffer) => {
    options.log.info(`[engine] ${chunk.toString().trimEnd()}`);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    options.log.warn(`[engine] ${chunk.toString().trimEnd()}`);
  });
  // From its first moment: the engine asks for its keys before it listens.
  child.on('message', (message: unknown) => {
    void options.answer(message).then((answer) => {
      if (answer !== undefined) child.postMessage(answer);
    });
  });
  let hasExited = false;
  const exited = new Promise<number>((resolve) => {
    child.once('exit', (code) => {
      hasExited = true;
      resolve(code);
    });
  });
  // The engine's last lines — `stopped`, `shutdown_failed`, `state_not_saved` — are in main.log
  // once the stop resolves (#273).
  const ended = endOfProcess(exited, [child.stdout, child.stderr], OUTPUT_END_LIMIT_MS).then(
    (outputEnded) => {
      if (!outputEnded) {
        options.log.warn('engine_output_open', { limitMs: OUTPUT_END_LIMIT_MS });
      }
    },
  );

  const port = await new Promise<number>((resolve, reject) => {
    const limit = setTimeout(() => {
      child.kill();
      reject(new Error(`The engine was not ready after ${String(READY_LIMIT_MS)} ms.`));
    }, READY_LIMIT_MS);
    child.on('message', (message: unknown) => {
      if (!isReadyMessage(message)) return;
      clearTimeout(limit);
      resolve(message.port);
    });
    void exited.then((code) => {
      clearTimeout(limit);
      reject(new Error(`The engine exited during startup with code ${String(code)}.`));
    });
  });

  return {
    port,
    exited,
    stop: async () => {
      if (!hasExited) {
        const stopped = await stopWithin(
          {
            exited,
            ask: () => {
              child.postMessage({ type: 'shutdown' } satisfies ShutdownMessage);
            },
            kill: () => {
              child.kill();
            },
          },
          { askMs: STOP_LIMIT_MS, exitMs: EXIT_LIMIT_MS },
          options.log,
        );
        // The output's end is read only after the exit: an engine not waited for any more has none.
        if (!stopped) return;
      }
      await ended;
    },
  };
}
