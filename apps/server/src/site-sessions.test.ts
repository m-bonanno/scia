import { ApiErrorCode, SessionIntent, type SessionCookie, SiteId } from '@scia/contracts';
import { isSignedHeld, sealFor } from '@scia/contracts/pairing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type KeyVault, MemoryVault } from './key-vault.ts';
import { createJsonLogger } from './logger.ts';
import { NUMBER_LASTS_MS, SESSION_MOST_CHARS, SiteSessions } from './site-sessions.ts';

const CODE = '0123456789abcdef'.repeat(4);
const NONCE = 'a-nonce-of-the-extension';
// Made up: no account anywhere has it.
const SECRET = 'spec-session-value';
const cookie: SessionCookie = {
  name: 'sessionid',
  value: SECRET,
  domain: '.instagram.com',
  path: '/',
  secure: true,
  httpOnly: true,
  hostOnly: false,
  expires: 1_900_000_000,
};
const { Press, Renew } = SessionIntent;

describe('SiteSessions', () => {
  let vault: MemoryVault;
  let sessions: SiteSessions;
  let clock: number;
  let lines: string[];

  const open = (kept: KeyVault = vault) =>
    SiteSessions.open({
      vault: kept,
      code: CODE,
      logger: createJsonLogger((line) => lines.push(line)),
      now: () => clock,
    });
  beforeEach(async () => {
    vault = new MemoryVault();
    clock = 0;
    lines = [];
    sessions = await open();
  });

  const number = async () => (await sessions.offer(NONCE)).number;
  async function message(
    given: { site?: SiteId; intent?: SessionIntent; number?: string; cookies?: unknown } = {},
  ) {
    const { site = SiteId.Instagram, intent = Press, cookies = [cookie] } = given;
    const about = { site, intent, number: given.number ?? (await number()) };
    return { ...about, sealed: await sealFor(CODE, about, JSON.stringify(cookies)) };
  }

  it('keeps a session handed over, in the vault, and says which sites it holds', async () => {
    await sessions.take(await message());

    expect(sessions.held()).toEqual([SiteId.Instagram]);
    expect(JSON.parse((await vault.read(SiteId.Instagram)) ?? '')).toEqual([cookie]);
  });

  it('signs what it says, for the number the extension chose', async () => {
    await sessions.take(await message());

    const { signature, ...said } = await sessions.offer(NONCE);

    expect(said.sites).toEqual([SiteId.Instagram]);
    expect(await isSignedHeld(CODE, NONCE, said, signature)).toBe(true);
  });

  it('holds after a restart what it held, and says one it cannot read back, to be forgotten or handed over again', async () => {
    await sessions.take(await message());
    await vault.write(SiteId.X, `${SECRET} is no list`);

    const again = await open();

    expect(again.held()).toEqual([SiteId.Instagram]);
    expect(again.kept()).toEqual([
      { site: SiteId.Instagram, notRead: false },
      { site: SiteId.X, notRead: true },
    ]);
    await again.forget(SiteId.X);
    expect(again.kept()).toEqual([{ site: SiteId.Instagram, notRead: false }]);
    expect(await vault.read(SiteId.X)).toBeUndefined();
    expect(lines.join('')).toContain('session_not_read');
    expect(lines.join('')).not.toContain(SECRET);
  });

  it('starts also when the vault answers nothing', async () => {
    const broken = new MemoryVault();
    vi.spyOn(broken, 'read').mockRejectedValue(new Error('Main did not read it.'));
    const started = await open(broken);
    expect(started.held()).toEqual([]);
    expect(started.kept()).toContainEqual({ site: SiteId.Instagram, notRead: true });

    await started.take(await message({ number: (await started.offer(NONCE)).number }));

    expect(started.kept()).toContainEqual({ site: SiteId.Instagram, notRead: false });
  });

  it('takes a number once, for a minute, and only one it gave', async () => {
    const once = await message();
    await sessions.take(once);
    await expect(sessions.take(once)).rejects.toMatchObject({ code: ApiErrorCode.Conflict });

    const late = await message();
    clock += NUMBER_LASTS_MS;
    await expect(sessions.take(late)).rejects.toMatchObject({ code: ApiErrorCode.Conflict });

    const invented = await message({ number: 'mine' });
    await expect(sessions.take(invented)).rejects.toMatchObject({ code: ApiErrorCode.Conflict });
  });

  it('refuses a session sent under another site’s name, or whose seal does not open', async () => {
    const given = await message();
    await expect(sessions.take({ ...given, site: SiteId.X })).rejects.toMatchObject({
      code: ApiErrorCode.InvalidRequest,
    });
    await expect(sessions.take({ ...(await message()), sealed: 'ab' })).rejects.toMatchObject({
      code: ApiErrorCode.InvalidRequest,
    });
    expect(sessions.held()).toEqual([]);
  });

  it.each([
    ['another site’s cookie', [cookie, { ...cookie, domain: '.facebook.com' }]],
    ['a line break in a value', [{ ...cookie, value: 'a\nb' }]],
    ['a tab in a name', [{ ...cookie, name: 'a\tb' }]],
    ['a line break in a path', [{ ...cookie, path: '/\n' }]],
    ['no cookie', []],
    ['what is no list', { cookie }],
    ['too much', [{ ...cookie, value: 'a'.repeat(SESSION_MOST_CHARS) }]],
  ])('refuses %s', async (_what, cookies) => {
    await expect(sessions.take(await message({ cookies }))).rejects.toMatchObject({
      code: ApiErrorCode.InvalidRequest,
    });
    expect(sessions.held()).toEqual([]);
    expect(await vault.read(SiteId.Instagram)).toBeUndefined();
  });

  it('renews a site it holds, and none that it does not', async () => {
    await expect(sessions.take(await message({ intent: Renew }))).rejects.toMatchObject({
      code: ApiErrorCode.NotFound,
    });

    await sessions.take(await message());
    await sessions.take(await message({ intent: Renew, cookies: [{ ...cookie, value: 'new' }] }));

    expect(await vault.read(SiteId.Instagram)).toContain('"new"');
  });

  it('lets nothing sent before a site was forgotten bring it back', async () => {
    await sessions.take(await message());
    const before = await message();
    const renewal = await message({ intent: Renew });

    await sessions.forget(SiteId.Instagram);

    await expect(sessions.take(before)).rejects.toMatchObject({ code: ApiErrorCode.Conflict });
    await expect(sessions.take(renewal)).rejects.toMatchObject({ code: ApiErrorCode.Conflict });
    expect(sessions.held()).toEqual([]);
    expect(await vault.read(SiteId.Instagram)).toBeUndefined();
  });

  it('lends the session of a page’s own site, until the site is forgotten', async () => {
    const PAGE = 'https://www.instagram.com/p/abc/';
    expect(sessions.lend(PAGE)).toBeUndefined();
    await sessions.take(await message());

    const lent = sessions.lend(PAGE);
    expect(lent?.cookies).toEqual([cookie]);
    expect(sessions.lend('https://www.tiktok.com/@a/video/1')).toBeUndefined();
    expect(sessions.lend('https://instagram.com.example/p/abc/')).toBeUndefined();

    await sessions.take(await message({ intent: Renew }));
    expect(lent?.forgotten.aborted).toBe(false);
    await sessions.forget(SiteId.Instagram);
    expect(lent?.forgotten.aborted).toBe(true);
    expect(sessions.lend(PAGE)).toBeUndefined();

    // Handed over again, it is lent anew.
    await sessions.take(await message());
    expect(sessions.lend(PAGE)?.forgotten.aborted).toBe(false);
  });

  it('forgets a site while its session is being kept', async () => {
    const taken = sessions.take(await message());
    const forgotten = sessions.forget(SiteId.Instagram);
    await Promise.all([taken, forgotten]);

    expect(sessions.held()).toEqual([]);
    expect(await vault.read(SiteId.Instagram)).toBeUndefined();
  });

  it('still says it holds a site the vault would not forget', async () => {
    await sessions.take(await message());
    vi.spyOn(vault, 'remove').mockRejectedValueOnce(new Error('The disk refuses.'));

    await expect(sessions.forget(SiteId.Instagram)).rejects.toThrow();
    expect(sessions.held()).toEqual([SiteId.Instagram]);
  });

  it('holds nothing the system would not keep, and keeps what it held before', async () => {
    // It fails once what it was given is on the disk.
    const write = vault.write.bind(vault);
    const refuse = () =>
      vi.spyOn(vault, 'write').mockImplementationOnce(async (name, key) => {
        await write(name, key);
        throw new Error('Main did not answer.');
      });
    refuse();
    await expect(sessions.take(await message())).rejects.toMatchObject({
      code: ApiErrorCode.KeyNotKept,
    });
    expect(sessions.held()).toEqual([]);
    expect(await vault.read(SiteId.Instagram)).toBeUndefined();

    await sessions.take(await message());
    refuse();
    await expect(
      sessions.take(await message({ intent: Renew, cookies: [{ ...cookie, value: 'new' }] })),
    ).rejects.toMatchObject({ code: ApiErrorCode.KeyNotKept });
    expect(sessions.held()).toEqual([SiteId.Instagram]);
    expect(await vault.read(SiteId.Instagram)).toContain(SECRET);
  });

  it('writes no cookie in the log', async () => {
    await sessions.take(await message());
    await sessions.take(await message({ cookies: { cookie } })).catch(() => undefined);
    await sessions.forget(SiteId.Instagram);

    expect(lines.join('')).toContain('session_kept');
    expect(lines.join('')).toContain('session_forgotten');
    expect(lines.join('')).not.toContain(SECRET);
    expect(lines.join('')).not.toContain('sessionid');
  });
});
