import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { HttpSource } from './http-source.ts';
import { PairTask } from './pair-task.ts';
import { startRangeServer } from './testing/range-server.ts';
import { scratchFolder } from './testing/scratch.ts';

it('says that it makes the file while the two are joined, and not before (#817)', async () => {
  const folder = await scratchFolder();
  const server = await startRangeServer({ body: randomBytes(1000) });
  const file = {
    url: server.url,
    headers: {},
    totalBytes: 1000,
    resumable: true,
    requestBytes: null,
  };
  const during: boolean[] = [];
  const pair: PairTask = new PairTask({
    source: new HttpSource('scia-test'),
    picture: file,
    sound: file,
    partPath: join(folder.path, 'Made.mp4.scia'),
    join: () => {
      during.push(pair.isMaking);
      return Promise.resolve();
    },
    connections: 1,
    segments: [{ start: 0, end: 2000, downloaded: 0 }],
    onBytes: () => during.push(pair.isMaking),
  });
  try {
    await pair.run(new AbortController().signal);
  } finally {
    await server.close();
    await folder.remove();
  }

  expect(during.length).toBeGreaterThan(2);
  expect(during.pop()).toBe(true);
  expect(during).not.toContain(true);
});
