import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { keptRows } from './kept-rows.ts';
import { allCompleted, rowOf, useRun, until } from './scia.ts';

describe("a page's video signed with a visitor's cookie (#882)", () => {
  const run = useRun();

  it('goes on after a restart with the cookie kept, which is gone once it is finished', async () => {
    const body = randomBytes(1024 * 1024 + 7);
    const site = run.keep(
      await startRangeServer({
        body: Buffer.from('<!doctype html><title>A video</title>'),
        contentType: 'text/html',
      }),
    );
    const files = run.keep(
      await startRangeServer({
        body,
        fileName: 'video.mp4',
        accepts: (_, cookie) => cookie === 'spec-visitor=spec-0000',
      }),
    );
    const profile = await run.profile();
    await keptRows(profile, [
      {
        url: site.url,
        fileName: 'video.mp4',
        status: DownloadStatus.Paused,
        video: {
          media: { ext: 'mp4', height: null },
          source: {
            url: files.url,
            headers: {},
            kind: 'file',
            requestBytes: null,
            sound: null,
            cookies: [
              {
                name: 'spec-visitor',
                value: 'spec-0000',
                domain: '127.0.0.1',
                path: '/',
                secure: false,
                hostOnly: true,
                expires: null,
              },
            ],
          },
        },
      },
    ]);
    const scia = await run.launch(profile);

    await rowOf(scia.page, 'video.mp4').getByRole('button', { name: 'Resume' }).click();
    await until(() => allCompleted(scia.page));
    await scia.quit();

    expect(Buffer.compare(await readFile(join(profile.downloads, 'video.mp4')), body)).toBe(0);
    expect(site.asked).toEqual([]);
    const state = await readFile(join(profile.path, 'engine', 'state.json'), 'utf8');
    expect(state).toContain('video.mp4');
    expect(state).not.toContain('spec-0000');
  });
});
