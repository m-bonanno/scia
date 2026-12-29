import { utilityProcess } from 'electron';
import { engineOf, type EngineProcessOptions } from './engine/engine-process.ts';
import type { StartedServer } from './engine/server-supervisor.ts';

export interface StartServerOptions extends EngineProcessOptions {
  readonly entry: string;
  readonly env: Record<string, string>;
}

export function startServer(options: StartServerOptions): Promise<StartedServer> {
  const child = utilityProcess.fork(options.entry, [], {
    env: options.env,
    stdio: 'pipe',
    serviceName: 'Scia engine',
  });
  return engineOf(child, options);
}
