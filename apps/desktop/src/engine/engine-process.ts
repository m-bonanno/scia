import type { ReadyMessage, ShutdownMessage } from '@scia/server';
import { EngineExited } from './engine-failure.ts';
import { endOfProcess, OUTPUT_END_LIMIT_MS } from './process-end.ts';
import { EXIT_LIMIT_MS, STOP_LIMIT_MS, stopAndRead } from './process-stop.ts';
import type { StartedServer } from './server-supervisor.ts';

// Never tuned against a warm start: the first launch after an install is slow (the antivirus
// scans the new files).
const READY_LIMIT_MS = 60_000;

export interface ServerLog {
  info(message: string): void;
  warn(message: string, details?: object): void;
}

export interface EngineProcessOptions {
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

// What main needs of the process it forked: Electron's `UtilityProcess`, whose exit can be heard
// before the last of its outputs.
export interface EngineProcess {
  readonly stdout: NodeJS.ReadableStream | null;
  readonly stderr: NodeJS.ReadableStream | null;
  on(event: 'message', heard: (message: unknown) => void): unknown;
  once(event: 'exit', heard: (code: number) => void): unknown;
  postMessage(message: unknown): void;
  kill(): unknown;
}

// Called as the process starts. Rejects when it ends, or says nothing in time, before it is ready.
export async function engineOf(
  child: EngineProcess,
  options: EngineProcessOptions,
): Promise<StartedServer> {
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

  // Its end, once its last lines are read: whoever hears of it may end Scia at once (#273).
  const over = ended.then(() => exited);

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
    void over.then((code) => {
      clearTimeout(limit);
      reject(new EngineExited(code));
    });
  });

  return {
    port,
    exited: over,
    stop: () =>
      stopAndRead(
        {
          exited,
          ended,
          hasExited: () => hasExited,
          ask: () => {
            child.postMessage({ type: 'shutdown' } satisfies ShutdownMessage);
          },
          kill: () => {
            child.kill();
          },
        },
        { askMs: STOP_LIMIT_MS, exitMs: EXIT_LIMIT_MS },
        options.log,
      ),
  };
}
