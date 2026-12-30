import { randomBytes } from 'node:crypto';
import { expect, it, onTestFinished } from 'vitest';
import { type RangeServerOptions, startRangeServer } from './range-server.ts';

const MIB = 1024 * 1024;
const body = randomBytes(MIB);

async function host(options: Partial<RangeServerOptions>) {
  const server = await startRangeServer({ body, ...options });
  onTestFinished(() => server.close());
  return server;
}

const ask = (url: string, range = `bytes=0-${String(MIB - 1)}`, signal?: AbortSignal) =>
  fetch(url, { headers: { range }, ...(signal === undefined ? {} : { signal }) });

// How long this many bodies take together, each checked whole.
async function timeOf(url: string, bodies: number): Promise<number> {
  const from = performance.now();
  await Promise.all(
    Array.from({ length: bodies }, async () => {
      const got = Buffer.from(await (await ask(url)).arrayBuffer());
      expect(Buffer.compare(got, body)).toBe(0);
    }),
  );
  return performance.now() - from;
}

// The margins are wide on the slow side only: a loaded machine makes a host slower, never faster.
it('holds each body to its speed, so that two take as long as one', async () => {
  const { url } = await host({ bytesPerSecond: 2 * MIB });

  expect(await timeOf(url, 1)).toBeGreaterThan(450);
  const two = await timeOf(url, 2);
  expect(two).toBeGreaterThan(450);
  expect(two).toBeLessThan(900);
});

it('holds all its bodies to one speed, so that two take twice as long as one', async () => {
  const { url } = await host({ totalBytesPerSecond: 2 * MIB });

  expect(await timeOf(url, 2)).toBeGreaterThan(740);
});

it('refuses the requests it is told to, and never the probe of the first byte', async () => {
  const seen: { nth: number; sending: number; start: number }[] = [];
  const answers = [undefined, 429, 'drop', 'silence'] as const;
  const { url } = await host({
    bytesPerSecond: MIB,
    refuses: (request) => {
      seen.push(request);
      return answers[request.nth - 1];
    },
  });

  const probe = await ask(url, 'bytes=0-0');
  expect(probe.status).toBe(206);
  await probe.arrayBuffer();
  const from = (start: number) => `bytes=${String(start)}-${String(MIB - 1)}`;
  const served = await ask(url, from(1000));
  expect(served.status).toBe(206);
  const refused = await ask(url, from(2000));
  expect(refused.status).toBe(429);
  expect(await refused.text()).toBe('');
  await expect(ask(url, from(3000))).rejects.toThrow('fetch failed');
  await expect(ask(url, from(4000), AbortSignal.timeout(200))).rejects.toMatchObject({
    name: 'TimeoutError',
  });
  await served.arrayBuffer();

  expect(seen).toEqual([
    { nth: 1, sending: 0, start: 1000 },
    { nth: 2, sending: 1, start: 2000 },
    { nth: 3, sending: 1, start: 3000 },
    { nth: 4, sending: 1, start: 4000 },
  ]);
});
