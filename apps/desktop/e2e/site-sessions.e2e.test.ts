import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX, heldSessionsSchema, SessionIntent, SiteId } from '@scia/contracts';
import { extensionTokenOf, sealFor } from '@scia/contracts/pairing';
import { describe, expect, it } from 'vitest';
import { type Scia, until, useRun } from './scia.ts';

// Made up: no account anywhere has it.
const SECRET = 'e2e-made-up-session-0123456789';

// As the extension does: it asks what Scia holds, seals the session for the number given, sends it.
async function handOver(scia: Scia, code: string): Promise<number> {
  const at = `${scia.origin}${API_PREFIX}/extension/sessions`;
  const headers = {
    authorization: `Bearer ${await extensionTokenOf(code)}`,
    'content-type': 'application/json',
  };
  const answer = await fetch(`${at}?nonce=a-nonce-of-the-e2e`, { headers });
  const { number } = heldSessionsSchema.parse(((await answer.json()) as { data: unknown }).data);
  const about = { site: SiteId.Instagram, intent: SessionIntent.Press, number };
  const cookies = [
    {
      name: 'sessionid',
      value: SECRET,
      domain: '.instagram.com',
      path: '/',
      secure: true,
      httpOnly: true,
      hostOnly: false,
      expires: null,
    },
  ];
  const sealed = await sealFor(code, about, JSON.stringify(cookies));
  const body = JSON.stringify({ ...about, sealed });
  return (await fetch(at, { method: 'PUT', headers, body })).status;
}

describe('the real app, with the session of a site (docs/adr/0034)', () => {
  const run = useRun();

  it('keeps it sealed by the system across a restart, and forgets it from Settings', async () => {
    const profile = await run.profile();
    const first = await run.launch(profile);
    const code = await readFile(join(profile.path, 'engine', 'extension-token'), 'utf8');
    expect(await handOver(first, code.trim())).toBe(204);
    await first.quit();

    const keys = join(profile.path, 'keys');
    expect(await readdir(keys)).toEqual(['instagram.key']);
    expect(await readFile(join(keys, 'instagram.key'), 'latin1')).not.toContain(SECRET);

    const again = await run.launch(profile);
    await again.page.getByRole('button', { name: 'Settings' }).click();
    const forget = again.page.getByRole('button', { name: 'Forget Instagram' });
    await forget.click();
    await again.page.getByRole('button', { name: 'Forget now' }).click();
    await again.page.getByText('Your accounts').waitFor({ state: 'detached' });

    expect(await readdir(keys)).toEqual([]);
    await until(async () => (await profile.log()).includes('session_forgotten'));
    expect(await profile.log()).not.toContain(SECRET);
  });
});
