import { join } from 'node:path';
import {
  API_PREFIX,
  ApiErrorCode,
  DEFAULT_API_PORT,
  IntegrationId,
  integrationLeftSchema,
  savedLinkSchema,
} from '@scia/contracts';
import { extensionTokenOf } from '@scia/contracts/pairing';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AllDebrid } from './alldebrid.ts';
import { createApp } from './app.ts';
import { DownloadManager } from './download-manager.ts';
import { createJsonLogger, type Logger } from './logger.ts';
import { Integrations } from './integrations.ts';
import { type KeyVault, MemoryVault } from './key-vault.ts';
import { SiteSessions } from './site-sessions.ts';
import { JsonStateStore } from './state-store.ts';
import { type AllDebridServer, startAllDebridServer } from './testing/alldebrid-server.ts';
import { scratchFolder, silentLogger } from './testing/scratch.ts';
import { silentSource } from './testing/silent-source.ts';

const APP_TOKEN = 'app-token-0000000000000000';
const EXTENSION_CODE = 'extension-code-000000000000';
const EXTENSION_TOKEN = await extensionTokenOf(EXTENSION_CODE);
const SESSIONS = await SiteSessions.open({
  vault: new MemoryVault(),
  code: EXTENSION_CODE,
  logger: silentLogger,
});
const ORIGIN = `http://127.0.0.1:${String(DEFAULT_API_PORT)}`;
// Made up: no account anywhere has these keys.
const KEY = 'spec-key-0000000000000000';
const PREMIUM_UNTIL = Date.UTC(2027, 5, 30, 12) / 1000;
const PREMIUM_DAY = new Date(PREMIUM_UNTIL * 1000).toISOString();

describe('the engine API, for the services Scia connects to', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let service: AllDebridServer;
  let manager: DownloadManager;
  let vault: MemoryVault;
  let app: Hono;

  async function appWith(keys: KeyVault, logger: Logger = silentLogger): Promise<Hono> {
    return createApp({
      manager,
      integrations: await Integrations.open({
        vault: keys,
        alldebrid: new AllDebrid({ api: service.api, userAgent: 'Scia/spec' }),
        logger,
      }),
      apiToken: APP_TOKEN,
      extensionCode: EXTENSION_CODE,
      sessions: SESSIONS,
      version: '1.2.3',
      port: () => DEFAULT_API_PORT,
      staticDir: undefined,
      logger,
    });
  }

  beforeEach(async () => {
    folder = await scratchFolder();
    service = await startAllDebridServer({
      accounts: {
        [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL },
        'blocked-key-0000000000000': { username: 'eve', refusal: 'AUTH_BLOCKED' },
        'banned-key-00000000000000': { username: 'mal', refusal: 'AUTH_USER_BANNED' },
      },
      hosts: { onefile: ['onefile.example'] },
      quotas: { onefile: { quota: 3, quotaMax: 10, quotaType: 'nb_download' } },
    });
    manager = await DownloadManager.open({
      source: silentSource,
      store: new JsonStateStore(join(folder.path, 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
    });
    vault = new MemoryVault();
    app = await appWith(vault);
  });
  afterEach(async () => {
    await manager.close();
    await service.close();
    await folder.remove();
  });

  function call(path: string, init: RequestInit & { token?: string; on?: Hono } = {}) {
    const { token, on, ...request } = init;
    return (on ?? app).request(`${ORIGIN}${API_PREFIX}${path}`, {
      ...request,
      headers: {
        'content-type': 'application/json',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
  }
  // A null token is no token at all.
  const connect = (apiKey: unknown, token: string | null = APP_TOKEN, on?: Hono) =>
    call('/integrations/alldebrid', {
      method: 'PUT',
      body: JSON.stringify(apiKey === undefined ? {} : { apiKey }),
      ...(token === null ? {} : { token }),
      ...(on === undefined ? {} : { on }),
    });
  async function codeOf(response: Response): Promise<string> {
    return ((await response.json()) as { error: { code: string } }).error.code;
  }

  it('lists the services to the app alone', async () => {
    expect((await call('/integrations')).status).toBe(401);
    expect((await call('/integrations', { token: EXTENSION_TOKEN })).status).toBe(403);

    const listed = await call('/integrations', { token: APP_TOKEN });

    expect(listed.status).toBe(200);
    expect(await listed.json()).toEqual({
      data: [
        { id: 'alldebrid', connected: false, account: null, failure: null, keyNotRead: false },
      ],
    });
  });

  it('connects a service with a key it accepts, and never says the key back', async () => {
    const connected = await connect(KEY);

    expect(connected.status).toBe(200);
    const body = await connected.text();
    expect(JSON.parse(body)).toEqual({
      data: {
        id: 'alldebrid',
        connected: true,
        account: {
          name: 'ada',
          premium: true,
          premiumUntil: PREMIUM_DAY,
        },
        failure: null,
        keyNotRead: false,
      },
    });
    expect(body).not.toContain(KEY);
    expect(await (await call('/integrations', { token: APP_TOKEN })).text()).not.toContain(KEY);
    expect(await vault.read(IntegrationId.AllDebrid)).toBe(KEY);
  });

  it('takes a key from the app alone', async () => {
    expect((await connect(KEY, null)).status).toBe(401);
    expect((await connect(KEY, EXTENSION_TOKEN)).status).toBe(403);
    expect(await vault.read(IntegrationId.AllDebrid)).toBeUndefined();
  });

  it('takes the key without what surrounded it when it was pasted', async () => {
    expect((await connect(`  ${KEY}\r\n`)).status).toBe(200);
    expect(await vault.read(IntegrationId.AllDebrid)).toBe(KEY);
  });

  it('refuses what cannot be a key before asking the service anything', async () => {
    for (const refused of [undefined, '', '   ', 'two words', 'line\nbreak', 'k'.repeat(257), 7]) {
      const response = await connect(refused);
      expect(response.status, JSON.stringify(refused)).toBe(400);
      expect(await codeOf(response)).toBe(ApiErrorCode.InvalidRequest);
    }
    expect(service.requests).toEqual([]);
  });

  it('says which refusal it was when the service does not take the key', async () => {
    for (const [key, code] of [
      ['nobody-key-00000000000000', ApiErrorCode.KeyRefused],
      ['blocked-key-0000000000000', ApiErrorCode.KeyBlocked],
      ['banned-key-00000000000000', ApiErrorCode.AccountBanned],
    ] as const) {
      const response = await connect(key);
      expect(response.status, key).toBe(422);
      expect(await codeOf(response)).toBe(code);
    }
    expect(await vault.read(IntegrationId.AllDebrid)).toBeUndefined();
  });

  it('answers 422 NETWORK_REFUSED when the service does not serve this network', async () => {
    service.misbehave({ error: 'NO_SERVER' });

    const response = await connect(KEY);

    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe(ApiErrorCode.NetworkRefused);
  });

  it("answers 502, and no code of a link, when the service answers a link's refusal to a question about the account", async () => {
    service.misbehave({ error: 'MUST_BE_PREMIUM' });

    const response = await connect(KEY);

    expect(response.status).toBe(502);
    expect(await codeOf(response)).toBe(ApiErrorCode.Unavailable);
  });

  it('answers 502 when the service could not be asked', async () => {
    service.misbehave({ status: 503 });

    const response = await connect(KEY);

    expect(response.status).toBe(502);
    expect(await codeOf(response)).toBe(ApiErrorCode.Unavailable);
  });

  it('answers 500, with a code of its own, when the system will not keep the key', async () => {
    const unkept: KeyVault = {
      read: () => Promise.resolve(undefined),
      write: () => Promise.reject(new Error('The system said no.')),
      remove: () => Promise.resolve(),
    };

    const response = await connect(KEY, APP_TOKEN, await appWith(unkept));

    expect(response.status).toBe(500);
    expect(await codeOf(response)).toBe(ApiErrorCode.KeyNotKept);
  });

  it('disconnects a service for the app alone, and the key is gone', async () => {
    await connect(KEY);
    const remove = (token?: string) =>
      call('/integrations/alldebrid', {
        method: 'DELETE',
        ...(token === undefined ? {} : { token }),
      });

    expect((await remove()).status).toBe(401);
    expect((await remove(EXTENSION_TOKEN)).status).toBe(403);
    expect(await vault.read(IntegrationId.AllDebrid)).toBe(KEY);

    expect((await remove(APP_TOKEN)).status).toBe(204);
    expect(await vault.read(IntegrationId.AllDebrid)).toBeUndefined();
    expect(await (await call('/integrations', { token: APP_TOKEN })).json()).toEqual({
      data: [
        { id: 'alldebrid', connected: false, account: null, failure: null, keyNotRead: false },
      ],
    });
  });

  it('answers 500, and stays connected, when the key cannot be removed', async () => {
    const kept = new MemoryVault();
    const stuck: KeyVault = {
      read: (name) => kept.read(name),
      write: (name, key) => kept.write(name, key),
      remove: () => Promise.reject(new Error('The system said no.')),
    };
    const on = await appWith(stuck);
    await connect(KEY, APP_TOKEN, on);

    const removed = await call('/integrations/alldebrid', {
      method: 'DELETE',
      token: APP_TOKEN,
      on,
    });

    expect(removed.status).toBe(500);
    expect(await codeOf(removed)).toBe(ApiErrorCode.InternalError);
    const listed = (await (await call('/integrations', { token: APP_TOKEN, on })).json()) as {
      data: { connected: boolean }[];
    };
    expect(listed.data[0]?.connected).toBe(true);
  });

  it('answers 404 for a service it does not know', async () => {
    const put = await call('/integrations/realdebrid', {
      method: 'PUT',
      token: APP_TOKEN,
      body: JSON.stringify({ apiKey: KEY }),
    });
    const removed = await call('/integrations/realdebrid', { method: 'DELETE', token: APP_TOKEN });

    expect(put.status).toBe(404);
    expect(await codeOf(put)).toBe(ApiErrorCode.NotFound);
    expect(removed.status).toBe(404);
  });
  describe('what the account has left', () => {
    const left = (token?: string) =>
      call('/integrations/alldebrid/left', token === undefined ? {} : { token });

    it('says until when it is premium and the hosts’ limits, to the app alone', async () => {
      await connect(KEY);

      const response = await left(APP_TOKEN);

      expect(response.status).toBe(200);
      const { data } = (await response.json()) as { data: unknown };
      expect(integrationLeftSchema.parse(data)).toEqual({
        account: { name: 'ada', premium: true, premiumUntil: PREMIUM_DAY },
        limits: [{ host: 'onefile', unit: 'downloads', left: 3, most: 10 }],
      });
      expect((await left()).status).toBe(401);
      expect((await left(EXTENSION_TOKEN)).status).toBe(403);
    });

    it('says the account also when the limits are not read', async () => {
      await connect(KEY);
      service.misbehave({ route: 'GET /v4.1/user/hosts', status: 503 });

      const { data } = (await (await left(APP_TOKEN)).json()) as { data: unknown };

      expect(data).toEqual({
        account: { name: 'ada', premium: true, premiumUntil: PREMIUM_DAY },
        limits: null,
      });
    });

    it('answers 409 with no service connected, and 404 for one it does not know', async () => {
      const none = await left(APP_TOKEN);

      expect(none.status).toBe(409);
      expect(await codeOf(none)).toBe(ApiErrorCode.ServiceNeeded);
      expect((await call('/integrations/realdebrid/left', { token: APP_TOKEN })).status).toBe(404);
    });
  });

  describe('the links saved on the account (#595)', () => {
    const links = '/integrations/alldebrid/links';
    const SAVED = 'https://onefile.example/saved?token=private';

    it('are read, saved and deleted by the app alone', async () => {
      await connect(KEY);
      const save = (link: unknown, token = APP_TOKEN) =>
        call(links, { method: 'POST', token, body: JSON.stringify({ link }) });

      expect((await save(SAVED)).status).toBe(204);
      const { data } = (await (await call(links, { token: APP_TOKEN })).json()) as {
        data: unknown[];
      };
      expect(data.map((each) => savedLinkSchema.parse(each).link)).toEqual([SAVED]);
      const remove = await call(`${links}/delete`, {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ links: [SAVED] }),
      });
      expect(remove.status).toBe(204);
      expect(await (await call(links, { token: APP_TOKEN })).json()).toEqual({ data: [] });

      expect((await call(links)).status).toBe(401);
      expect((await call(links, { token: EXTENSION_TOKEN })).status).toBe(403);
      expect((await save(SAVED, EXTENSION_TOKEN)).status).toBe(403);
      expect(
        (
          await call(`${links}/delete`, {
            method: 'POST',
            token: EXTENSION_TOKEN,
            body: JSON.stringify({ links: [SAVED] }),
          })
        ).status,
      ).toBe(403);
    });

    it('answers 422 for one the service does not save, and 502 for a service that cannot be asked', async () => {
      await connect(KEY);
      const save = () =>
        call(links, { method: 'POST', token: APP_TOKEN, body: JSON.stringify({ link: SAVED }) });
      service.misbehave({ error: 'USER_LINK_INVALID', times: 1 });

      const refused = await save();
      expect(refused.status).toBe(422);
      expect(await codeOf(refused)).toBe(ApiErrorCode.LinkRefused);
      service.misbehave({ status: 503 });
      expect((await save()).status).toBe(502);
    });

    it('answers 400 for what is no link, and 409 with no service connected', async () => {
      const post = (path: string, body: unknown) =>
        call(path, { method: 'POST', token: APP_TOKEN, body: JSON.stringify(body) });

      expect((await post(links, { link: SAVED })).status).toBe(409);
      expect((await call(links, { token: APP_TOKEN })).status).toBe(409);
      await connect(KEY);
      expect((await post(links, { link: 'magnet:?xt=1' })).status).toBe(400);
      expect((await post(links, {})).status).toBe(400);
      expect((await post(`${links}/delete`, { links: [] })).status).toBe(400);
      expect((await post('/integrations/realdebrid/links', { link: SAVED })).status).toBe(404);
    });

    it('never writes one in the log', async () => {
      const lines: string[] = [];
      const loud = await appWith(
        vault,
        createJsonLogger((line) => lines.push(line)),
      );
      await connect(KEY, APP_TOKEN, loud);
      for (const how of [
        { error: 'USER_LINK_INVALID' },
        { status: 503 },
        { nonsense: true },
      ] as const) {
        service.misbehave({ ...how, times: 1 });
        await call(links, {
          method: 'POST',
          token: APP_TOKEN,
          body: JSON.stringify({ link: SAVED }),
          on: loud,
        });
      }

      expect(lines.join('')).toContain('service_connected');
      expect(lines.join('')).not.toContain('onefile.example');
    });
  });

  describe("a code confirmed on the service's site", () => {
    const code = (
      method: string,
      token: string | null = APP_TOKEN,
      path = 'alldebrid',
      on?: Hono,
    ) =>
      call(`/integrations/${path}/code`, {
        method,
        ...(token === null ? {} : { token }),
        ...(on === undefined ? {} : { on }),
      });

    it('gives a code to the app alone, and none of what the service gives the key for', async () => {
      expect((await code('POST', EXTENSION_TOKEN)).status).toBe(403);
      expect((await code('POST', null)).status).toBe(401);

      const response = await code('POST');

      expect(response.status).toBe(201);
      const { data } = (await response.json()) as { data: Record<string, unknown> };
      expect(Object.keys(data).sort()).toEqual(['code', 'expiresAt', 'failure', 'status', 'url']);
      expect(data).toMatchObject({ status: 'waiting', failure: null });
    });

    it('says what became of the code given last, to the app alone', async () => {
      expect((await code('GET')).status).toBe(404);
      await code('POST');

      expect((await code('GET', EXTENSION_TOKEN)).status).toBe(403);
      const response = await code('GET');
      expect(response.status).toBe(200);
      expect(((await response.json()) as { data: { status: string } }).data.status).toBe('waiting');
    });

    it('forgets the code when the app cancels it', async () => {
      await code('POST');

      expect((await code('DELETE', EXTENSION_TOKEN)).status).toBe(403);
      expect((await code('DELETE')).status).toBe(204);
      expect((await code('GET')).status).toBe(404);
    });

    it('answers 409, and asks the service nothing, while the service is connected', async () => {
      await connect(KEY);

      const response = await code('POST');

      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe(ApiErrorCode.Conflict);
      expect(service.requests.some((request) => request.url === '/v4.1/pin/get')).toBe(false);
    });

    it('forgets only the code a cancel names, when it names one', async () => {
      const given = ((await (await code('POST')).json()) as { data: { code: string } }).data.code;

      expect(
        (
          await call(`/integrations/alldebrid/code?code=ZZZZ`, {
            method: 'DELETE',
            token: APP_TOKEN,
          })
        ).status,
      ).toBe(204);
      expect((await code('GET')).status).toBe(200);
      expect(
        (
          await call(`/integrations/alldebrid/code?code=${given}`, {
            method: 'DELETE',
            token: APP_TOKEN,
          })
        ).status,
      ).toBe(204);
      expect((await code('GET')).status).toBe(404);
    });

    it('answers 502 when the service gives no code', async () => {
      service.misbehave({ status: 503 });

      const response = await code('POST');

      expect(response.status).toBe(502);
      expect(await codeOf(response)).toBe(ApiErrorCode.Unavailable);
    });

    // Settings closed while the code waits (#146): the page reads the code no more, and main hears
    // the service connected in the engine's events, the code and the key in none of them.
    it('says in its events that the service connected, once a code nobody reads any more is confirmed', async () => {
      const integrations = await Integrations.open({
        vault: new MemoryVault(),
        alldebrid: new AllDebrid({ api: service.api, userAgent: 'Scia/spec' }),
        logger: silentLogger,
        codePollMs: 5,
      });
      const heard = await DownloadManager.open({
        source: silentSource,
        store: new JsonStateStore(join(folder.path, 'heard', 'state.json')),
        defaultDirectory: join(folder.path, 'downloads'),
        logger: silentLogger,
        services: integrations,
      });
      const listening = createApp({
        manager: heard,
        integrations,
        apiToken: APP_TOKEN,
        extensionCode: EXTENSION_CODE,
        sessions: SESSIONS,
        version: '1.2.3',
        port: () => DEFAULT_API_PORT,
        staticDir: undefined,
        logger: silentLogger,
      });
      const events = await listening.request(`${ORIGIN}${API_PREFIX}/events`, {
        headers: { authorization: `Bearer ${APP_TOKEN}` },
      });
      const reader = (events.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let heardSoFar = '';
      const snapshots = () =>
        [...heardSoFar.matchAll(/^data: (.*)$/gm)].map(
          (match) => JSON.parse(match[1] ?? '') as { connectedServices: string[] },
        );
      const readUntil = async (done: () => boolean) => {
        while (!done()) {
          const { value, done: ended } = await reader.read();
          if (ended) break;
          heardSoFar += decoder.decode(value, { stream: true });
        }
      };
      try {
        await readUntil(() => snapshots().length > 0);
        expect(snapshots()[0]?.connectedServices).toEqual([]);
        const given = await code('POST', APP_TOKEN, 'alldebrid', listening);
        const { code: pin } = ((await given.json()) as { data: { code: string } }).data;

        service.confirmCode(pin, KEY);
        await readUntil(() => snapshots().some((each) => each.connectedServices.length > 0));

        expect(snapshots().at(-1)?.connectedServices).toEqual(['alldebrid']);
        expect(heardSoFar).not.toContain(KEY);
        expect(heardSoFar).not.toContain(pin);
      } finally {
        await reader.cancel();
        await heard.close();
      }
    });

    it('answers 404 for a service it does not know', async () => {
      for (const method of ['POST', 'GET', 'DELETE']) {
        expect((await code(method, APP_TOKEN, 'realdebrid')).status, method).toBe(404);
      }
    });
  });
});
