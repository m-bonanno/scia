import { PORT_TAKEN_EXIT_CODE } from '@scia/contracts';

export const EngineFailure = {
  // Another program has the engine's port: at the first start, or at the last of the restarts.
  PortTaken: 'port-taken',
  // The first start: the engine exited for anything else, or said nothing in time.
  NeverStarted: 'never-started',
  // It started, exited by itself, and starting it again stopped being worth trying.
  KeepsStopping: 'keeps-stopping',
} as const;
export type EngineFailure = (typeof EngineFailure)[keyof typeof EngineFailure];

export class EngineExited extends Error {
  readonly code: number;

  constructor(code: number) {
    super(`The engine exited during startup with code ${String(code)}.`);
    this.code = code;
  }
}

export function failureOfStart(error: unknown): EngineFailure {
  return error instanceof EngineExited && error.code === PORT_TAKEN_EXIT_CODE
    ? EngineFailure.PortTaken
    : EngineFailure.NeverStarted;
}

// `last` is why the last restart failed, when it was a restart that did.
export function failureOfRestarts(last: unknown): EngineFailure {
  return failureOfStart(last) === EngineFailure.PortTaken
    ? EngineFailure.PortTaken
    : EngineFailure.KeepsStopping;
}

export interface EngineFailureDetails {
  readonly port: number;
  readonly logPath: string;
}

export interface EngineFailureNotice {
  readonly title: string;
  readonly body: string;
}

// What the person is told when Scia gives up on its engine: the fact, and a remedy only where
// one is known. Of an engine that keeps stopping nothing is known but what the log says.
export function engineFailureNotice(
  failure: EngineFailure,
  details: EngineFailureDetails,
): EngineFailureNotice {
  const log = `Technical details: ${details.logPath}`;
  if (failure === EngineFailure.PortTaken) {
    return {
      title: 'Scia cannot run',
      body: `Another program is using port ${String(details.port)}, which Scia needs. Close that program and open Scia again.\n\n${log}`,
    };
  }
  if (failure === EngineFailure.NeverStarted) {
    return {
      title: 'Scia cannot start',
      body: `The download engine did not start. Open Scia again.\n\n${log}`,
    };
  }
  return {
    title: 'Scia has to close',
    body: `The download engine keeps stopping, and Scia gave up starting it again. Open Scia again.\n\n${log}`,
  };
}
