import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { type AddressInfo, createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { APP_DIR, endProcess, START_LIMIT_MS, until, useRun } from './scia.ts';

const electron = createRequire(import.meta.url)('electron') as string;

// Started by hand: main shows a box nobody answers here, and playwright-core would wait for a page.
describe('the real app, whose engine cannot start', () => {
  const run = useRun();

  it('says that its port is taken, the engine’s own last line in the log before it (#793)', async () => {
    const profile = await run.profile();
    const other = createServer().listen(0, '127.0.0.1');
    await once(other, 'listening');
    const { port } = other.address() as AddressInfo;
    const scia = spawn(
      electron,
      [APP_DIR, `--user-data-dir=${profile.path}`, `--port=${String(port)}`],
      { stdio: 'ignore' },
    );
    try {
      await until(async () => (await profile.log()).includes('engine_gave_up'), START_LIMIT_MS);

      expect(await profile.log()).toMatch(
        /"event":"listen_failed"[\s\S]*engine_gave_up {[^}]*failure: 'port-taken'/,
      );
    } finally {
      other.close();
      if (scia.pid !== undefined) await endProcess(scia.pid);
    }
  });
});
