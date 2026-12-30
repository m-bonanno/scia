import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import config from '../vitest.config.ts';

// TEST-NET-1 (RFC 5737), which routes nowhere: a guard not loaded reaches no one.
const RESERVED = 'http://192.0.2.1/';

it('refuses a spec any host but this computer, and a Node process it starts too', async () => {
  await expect(fetch(RESERVED, { signal: AbortSignal.timeout(2000) })).rejects.toMatchObject({
    code: 'NET_GUARD',
  });

  const child = spawnSync(
    process.execPath,
    ['-e', `fetch('${RESERVED}').catch(({ code }) => process.stdout.write(String(code)))`],
    { encoding: 'utf8', timeout: 10_000 },
  );
  expect(child.stdout).toBe('NET_GUARD');
});

it('leaves no project of `npm test` a Node of its own options, which would lose the guard', () => {
  const inline = (config.test?.projects ?? []).filter((project) => typeof project === 'object');
  expect(inline.length).toBeGreaterThan(0);
  for (const { test } of inline) expect(test.env ?? {}).not.toHaveProperty('NODE_OPTIONS');
});
