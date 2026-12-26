import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { hashOfTorrent, torrentOf } from '@scia/server/testing/torrent.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import {
  APP_DIR,
  endProcess,
  START_LIMIT_MS,
  type Profile,
  until,
  useRun,
  within,
} from './scia.ts';

// The program Scia runs in, as a person's system starts it: playwright-core starts the first one.
const electron = createRequire(import.meta.url)('electron') as string;

// The rows wait for a service: none is connected, and the service is asked nothing.
const rowsOf = (page: Page) =>
  page.getByRole('row').filter({ hasText: 'Connect AllDebrid in Settings' });

async function torrentFile(profile: Profile, name: string): Promise<string> {
  const path = join(profile.path, `${name}.torrent`);
  await writeFile(path, torrentOf(name));
  return path;
}

// What the system does with a file opened with Scia: it starts Scia with the file's path, also
// while a Scia runs (docs/adr/0033; #598).
describe('the real app, with .torrent files opened from the system', () => {
  const run = useRun();

  it('takes the file it is started with, and those of a second start, which leaves one Scia', async () => {
    const profile = await run.profile();
    const first = await torrentFile(profile, 'First of all');
    const second = await torrentFile(profile, 'Second one');
    await torrentFile(profile, 'Third one');

    const scia = await run.launch(profile, { args: [first] });
    await until(async () => (await rowsOf(scia.page).count()) === 1);
    await scia.page.getByText('First of all').waitFor();

    // One by its path and one by its name alone, from the folder it is in, beside a file of
    // another kind.
    const other = spawn(
      electron,
      [APP_DIR, `--user-data-dir=${profile.path}`, second, 'Third one.torrent', 'photo.jpg'],
      { cwd: profile.path, stdio: 'ignore' },
    );
    await within(once(other, 'exit'), START_LIMIT_MS, 'The second Scia did not end');

    await until(async () => (await rowsOf(scia.page).count()) === 3);
    await scia.page.getByText('Second one').waitFor();
    await scia.page.getByText('Third one').waitFor();
    // One Scia, and nothing in its log that says what the person's torrents are.
    const log = await profile.log();
    expect(log.match(/ boot {/g)).toHaveLength(1);
    for (const name of ['First of all', 'Second one', 'Third one']) {
      expect(log).not.toContain(name);
      expect(log).not.toContain(hashOfTorrent(torrentOf(name)));
    }
  });

  it('starts again with a file opened while it quits', async () => {
    const profile = await run.profile();
    const late = await torrentFile(profile, 'Late one');
    const scia = await run.launch(profile);

    // The second start, told as Electron tells it: a real one would come after so short a quit.
    await scia.app.evaluate(({ app }, file) => {
      app.quit();
      app.emit('second-instance', {}, [process.execPath, file], '/');
    }, late);
    await within(scia.exited, START_LIMIT_MS, 'Scia did not end after a quit');

    // The Scia that started after it, which playwright-core did not start.
    const starts = async () => [...(await profile.log()).matchAll(/ boot {[^}]*pid: (\d+)/g)];
    try {
      await until(async () => (await starts()).length === 2, START_LIMIT_MS);
      const state = join(profile.path, 'engine', 'state.json');
      const hash = hashOfTorrent(torrentOf('Late one')) ?? '';
      await until(
        async () => (await readFile(state, 'utf8').catch(() => '')).includes(hash),
        START_LIMIT_MS,
      );
    } finally {
      const [, second] = await starts();
      if (second !== undefined) await endProcess(Number(second[1]));
    }
  });
});
