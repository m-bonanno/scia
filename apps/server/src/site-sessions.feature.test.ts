import { join } from 'node:path';
import { API_PREFIX, DEFAULT_API_PORT, heldSessionsSchema, SiteId } from '@scia/contracts';
import { extensionTokenOf, sealFor } from '@scia/contracts/pairing';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllDebrid } from './alldebrid.ts';
import { createApp } from './app.ts';
import { DownloadManager } from './download-manager.ts';
import { Integrations } from './integrations.ts';
import { MemoryVault } from './key-vault.ts';
import { SiteSessions } from './site-sessions.ts';
import { JsonStateStore } from './state-store.ts';
import { scratchFolder, silentLogger } from './testing/scratch.ts';
import { silentSource } from './testing/silent-source.ts';

const APP_TOKEN = 'app-token-0000000000000000';
const CODE = 'extension-code-000000000000';
const EXTENSION_TOKEN = await extensionTokenOf(CODE);
const NONCE = 'a-nonce-of-the-extension';
// Made up: no account anywhere has it.
const SECRET = 'spec-session-value';

describe('the engine API, for the sessions of the sites', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let manager: DownloadManager;
  let vault: MemoryVault;
  let app: Hono;

  beforeEach(async () => {
    folder = await scratchFolder();
    manager = await DownloadManager.open({
      source: silentSource,
      store: new JsonStateStore(join(folder.path, 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
    });
    vault = new MemoryVault();
    app = createApp({
      manager,
      integrations: await Integrations.open({
        vault,
        alldebrid: new AllDebrid({ api: 'http://127.0.0.1:9', userAgent: 'Scia/spec' }),
        logger: silentLogger,
      }),
      sessions: await SiteSessions.open({ vault, code: CODE, logger: silentLogger }),
      apiToken: APP_TOKEN,
      extensionCode: CODE,
      version: '1.2.3',
      port: () => DEFAULT_API_PORT,
      staticDir: undefined,
      logger: silentLogger,
    });
  });
  afterEach(async () => {
    await manager.close();
    await folder.remove();
  });

  const call = async (method: string, path: string, token: string, body?: unknown) =>
    app.request(`http://127.0.0.1:${String(DEFAULT_API_PORT)}${API_PREFIX}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const offered = async () => {
    const answer = await call('GET', `/extension/sessions?nonce=${NONCE}`, EXTENSION_TOKEN);
    return heldSessionsSchema.parse(((await answer.json()) as { data: unknown }).data);
  };
  const sealed = async (intent: 'press' | 'renew' = 'press') => {
    const about = { site: SiteId.Instagram, intent, number: (await offered()).number };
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
    return { ...about, sealed: await sealFor(CODE, about, JSON.stringify(cookies)) };
  };

  it('takes a session from the extension, lists its site to the app by name alone, and forgets it', async () => {
    const taken = await call('PUT', '/extension/sessions', EXTENSION_TOKEN, await sealed());
    expect(taken.status).toBe(204);
    expect((await offered()).sites).toEqual(['instagram']);

    const listed = await call('GET', '/sessions', APP_TOKEN);
    expect(await listed.json()).toEqual({ data: [{ site: 'instagram', notRead: false }] });

    expect((await call('DELETE', '/sessions/instagram', APP_TOKEN)).status).toBe(204);
    expect((await offered()).sites).toEqual([]);
    expect(await vault.read(SiteId.Instagram)).toBeUndefined();
  });

  it('lets the extension neither list the sites as the app does nor forget one', async () => {
    expect((await call('GET', '/sessions', EXTENSION_TOKEN)).status).toBe(403);
    expect((await call('DELETE', '/sessions/instagram', EXTENSION_TOKEN)).status).toBe(403);
  });

  it('says why it takes none', async () => {
    const put = (body: unknown) => call('PUT', '/extension/sessions', EXTENSION_TOKEN, body);

    expect((await call('GET', '/extension/sessions', EXTENSION_TOKEN)).status).toBe(400);
    expect((await put({})).status).toBe(400);
    expect((await put({ ...(await sealed()), site: 'youtube' })).status).toBe(400);
    expect((await put({ ...(await sealed()), site: 'x' })).status).toBe(400);
    expect((await put({ ...(await sealed()), number: 'mine' })).status).toBe(409);
    expect((await put(await sealed('renew'))).status).toBe(404);
    expect((await put({ ...(await sealed()), sealed: 'a'.repeat(600_000) })).status).toBe(413);
    expect((await call('DELETE', '/sessions/youtube', APP_TOKEN)).status).toBe(404);

    vi.spyOn(vault, 'write').mockRejectedValueOnce(new Error('No protected storage.'));
    const refused = await put(await sealed());
    expect(refused.status).toBe(500);
    const said = await refused.text();
    expect(said).toContain('KEY_NOT_KEPT');
    expect(said).not.toContain(SECRET);
  });
});
