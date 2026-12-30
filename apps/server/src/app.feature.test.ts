import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  AccountMagnetRefusal,
  API_PREFIX,
  ApiErrorCode,
  DEFAULT_API_PORT,
  IntegrationId,
  type Magnet,
  magnetSchema,
  MAX_URLS_PER_REQUEST,
  SETTINGS_LIMITS,
  TORRENT_MOST_BYTES,
} from '@scia/contracts';
import { extensionTokenOf } from '@scia/contracts/pairing';
import { BundleFailure, UnlockFailure } from '@scia/core';
import { DEFAULT_FONT } from '@scia/contracts/font';
import { DEFAULT_THEME } from '@scia/contracts/theme';
import type { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AllDebrid, MAGNET_FILES_AT_MOST } from './alldebrid.ts';
import { createApp } from './app.ts';
import { DownloadManager, ManagerError, ManagerRefusal } from './download-manager.ts';
import { Integrations } from './integrations.ts';
import { MemoryVault } from './key-vault.ts';
import type { LinkResolver } from './link-resolver.ts';
import type { MagnetState } from './magnet-service.ts';
import { ServiceError } from './service-error.ts';
import { SiteSessions } from './site-sessions.ts';
import { JsonStateStore } from './state-store.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';
import { silentSource } from './testing/silent-source.ts';
import { hashOfTorrent, torrentOf } from './testing/torrent.ts';
import { TorrentFiles } from './torrent-files.ts';

const APP_TOKEN = 'app-token-0000000000000000';
const EXTENSION_CODE = 'extension-code-000000000000';
const EXTENSION_TOKEN = await extensionTokenOf(EXTENSION_CODE);
const SESSIONS = await SiteSessions.open({
  vault: new MemoryVault(),
  code: EXTENSION_CODE,
  logger: silentLogger,
});
const ORIGIN = `http://127.0.0.1:${String(DEFAULT_API_PORT)}`;

describe('the engine API', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let manager: DownloadManager;
  let app: Hono;
  let integrations: Integrations;

  beforeEach(async () => {
    folder = await scratchFolder();
    manager = await DownloadManager.open({
      source: silentSource,
      store: new JsonStateStore(join(folder.path, 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      torrents: new TorrentFiles(join(folder.path, 'torrents'), silentLogger),
      logger: silentLogger,
    });
    // No service is connected here, so none is ever asked (integrations.feature.test.ts).
    integrations = await Integrations.open({
      vault: new MemoryVault(),
      alldebrid: new AllDebrid({ api: 'http://127.0.0.1:9', userAgent: 'Scia/spec' }),
      logger: silentLogger,
    });
    app = appOf(manager);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await manager.close();
    await folder.remove();
  });

  function appOf(engine: DownloadManager): Hono {
    return createApp({
      manager: engine,
      integrations,
      apiToken: APP_TOKEN,
      extensionCode: EXTENSION_CODE,
      sessions: SESSIONS,
      version: '1.2.3',
      port: () => DEFAULT_API_PORT,
      staticDir: undefined,
      logger: silentLogger,
    });
  }

  function call(path: string, init: RequestInit & { token?: string; origin?: string } = {}) {
    const { token, origin, ...request } = init;
    return app.request(`${origin ?? ORIGIN}${API_PREFIX}${path}`, {
      ...request,
      headers: {
        'content-type': 'application/json',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
    });
  }

  async function codeOf(response: Response): Promise<string> {
    return ((await response.json()) as { error: { code: string } }).error.code;
  }

  async function addedIds(count: number): Promise<string[]> {
    const added = (await (
      await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({
          urls: Array.from({ length: count }, (_, n) => `https://example.com/${String(n)}.zip`),
        }),
      })
    ).json()) as { data: { id: string }[] };
    return added.data.map((download) => download.id);
  }

  it('says it is Scia without a token, so the extension can look for it', async () => {
    const response = await call('/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { name: 'scia', version: '1.2.3' } });
  });

  it('answers nothing else without a token, or with a wrong one', async () => {
    expect((await call('/downloads')).status).toBe(401);
    const wrong = await call('/downloads', { token: 'not-the-token' });
    expect(wrong.status).toBe(401);
    expect(await codeOf(wrong)).toBe(ApiErrorCode.Unauthorized);
  });

  it('refuses a request that reached it under another host name', async () => {
    const response = await call('/health', { origin: 'http://evil.example:47821' });

    expect(response.status).toBe(403);
  });

  it('adds downloads for the app and lists them', async () => {
    const added = await call('/downloads', {
      method: 'POST',
      token: APP_TOKEN,
      body: JSON.stringify({ urls: ['https://example.com/a.zip', 'https://example.com/b.zip'] }),
    });

    expect(added.status).toBe(201);
    const listed = (await (await call('/downloads', { token: APP_TOKEN })).json()) as {
      data: { fileName: string }[];
    };
    expect(listed.data.map((download) => download.fileName)).toEqual(['a.zip', 'b.zip']);
  });

  // The page cuts a paste into requests of this many (#142): an add takes as many, and no more.
  it('takes as many links in one add as a request holds, and refuses one more', async () => {
    const add = (count: number) =>
      call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({
          urls: Array.from({ length: count }, (_, n) => `https://example.com/${String(n)}.zip`),
        }),
      });

    const refused = await add(MAX_URLS_PER_REQUEST + 1);

    expect(refused.status).toBe(400);
    expect(await codeOf(refused)).toBe(ApiErrorCode.InvalidRequest);
    expect(manager.snapshot().downloads).toEqual([]);
    expect((await add(MAX_URLS_PER_REQUEST)).status).toBe(201);
    expect(manager.snapshot().downloads).toHaveLength(MAX_URLS_PER_REQUEST);
  });

  it('lets the extension add downloads and magnets, and nothing else', async () => {
    const added = await call('/downloads', {
      method: 'POST',
      token: EXTENSION_TOKEN,
      body: JSON.stringify({
        urls: ['https://example.com/film.mkv'],
        referrer: 'https://example.com/page',
      }),
    });
    expect(added.status).toBe(201);
    const inFolder = await call('/downloads', {
      method: 'POST',
      token: EXTENSION_TOKEN,
      body: JSON.stringify({
        urls: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
        pageFolder: { name: 'A trip to the lake', press: randomUUID() },
      }),
    });
    expect(inFolder.status).toBe(201);
    expect(manager.snapshot().groups.map(({ name }) => name)).toEqual(['A trip to the lake']);
    // A name, never a folder of this computer (#940).
    const chosen = await call('/folders', {
      method: 'POST',
      token: EXTENSION_TOKEN,
      body: JSON.stringify({ directory: tmpdir() }),
    });
    expect(chosen.status).toBe(403);
    expect((await call('/extension/check', { token: EXTENSION_TOKEN })).status).toBe(204);
    const worn = await call('/extension/theme', { token: EXTENSION_TOKEN });
    expect(await worn.json()).toEqual({
      data: { theme: manager.settings().theme, font: manager.settings().font },
    });
    const magnet = await call('/magnets', {
      method: 'POST',
      token: EXTENSION_TOKEN,
      body: JSON.stringify({ magnets: [`magnet:?xt=urn:btih:${'a'.repeat(40)}`] }),
    });
    expect(magnet.status).toBe(201);
    // The code the token is made from stays home (docs/adr/0034): on its own it opens nothing.
    expect((await call('/extension/check', { token: EXTENSION_CODE })).status).toBe(401);
    expect((await call('/extension/check', { token: 'an-old-code' })).status).toBe(401);

    for (const path of ['/downloads', '/settings', '/extension/pairing', '/events']) {
      const response = await call(path, { token: EXTENSION_TOKEN });
      expect(response.status).toBe(403);
    }
  });

  it('says on a quiet stream of events that it is still there, between one list and the next', async () => {
    const quiet = createApp({
      manager,
      integrations,
      apiToken: APP_TOKEN,
      extensionCode: EXTENSION_CODE,
      sessions: SESSIONS,
      version: '1.2.3',
      port: () => DEFAULT_API_PORT,
      staticDir: undefined,
      logger: silentLogger,
      eventsKeepAliveMs: 30,
    });
    const response = await quiet.request(`${ORIGIN}${API_PREFIX}/events`, {
      headers: { authorization: `Bearer ${APP_TOKEN}` },
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    const comment = ': idle\n\n';

    // The list as it is; then nothing changes, and the engine says so with comments, which a
    // reader of events passes over.
    let heard = '';
    while (heard.split(comment).length < 4) {
      const { done, value } = await reader.read();
      if (done) break;
      heard += decoder.decode(value, { stream: true });
    }
    await reader.cancel();

    expect(
      heard.startsWith(
        'event: snapshot\ndata: {"downloads":[],"magnets":[],"bundles":[],"groups":[],"paused":false,"watchClipboard":false,"windowClose":"ask","connectedServices":[],"codeConnectFailed":null}\n\n',
      ),
    ).toBe(true);
    expect(heard.match(/event: snapshot/g)).toHaveLength(1);
    expect(heard.split(comment).length).toBeGreaterThanOrEqual(4);
  });

  it('leaves nothing behind for a stream of events whose listener has gone', async () => {
    const quiet = createApp({
      manager,
      integrations,
      apiToken: APP_TOKEN,
      extensionCode: EXTENSION_CODE,
      sessions: SESSIONS,
      version: '1.2.3',
      port: () => DEFAULT_API_PORT,
      staticDir: undefined,
      logger: silentLogger,
      eventsKeepAliveMs: 37,
    });
    const asked = vi.spyOn(manager, 'nextChange');
    const started = vi.spyOn(globalThis, 'setInterval');
    const cleared = vi.spyOn(globalThis, 'clearInterval');
    const response = await quiet.request(`${ORIGIN}${API_PREFIX}/events`, {
      headers: { authorization: `Bearer ${APP_TOKEN}` },
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    // Nothing changes: the route is waiting on the manager, with a sign of life every 37 ms.
    await vi.waitFor(() => {
      expect(asked.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    const stillHere = started.mock.results[started.mock.calls.findIndex((call) => call[1] === 37)];

    await reader.cancel();

    // The wait is called off through the signal the route handed over, and its timer stopped.
    await vi.waitFor(() => {
      expect(asked.mock.calls.at(-1)?.[1]?.aborted).toBe(true);
      expect(cleared).toHaveBeenCalledWith(stillHere?.value);
    });
  });

  it('sends one download that has not begun to another folder (#39)', async () => {
    const directory = resolve('films');
    const move = vi
      .spyOn(manager, 'setDirectory')
      .mockImplementation(async (id) => manager.find(id));
    const { data: downloads } = (await (
      await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ urls: ['https://a.test/x.zip'] }),
      })
    ).json()) as { data: { id: string }[] };
    const put = (token: string, body: object) =>
      call(`/downloads/${downloads[0]?.id ?? ''}/directory`, {
        method: 'PUT',
        token,
        body: JSON.stringify(body),
      });

    expect((await put(EXTENSION_TOKEN, { directory })).status).toBe(403);
    expect((await put(APP_TOKEN, {})).status).toBe(400);
    expect(move).not.toHaveBeenCalled();
    expect((await put(APP_TOKEN, { directory })).status).toBe(200);
    expect(move).toHaveBeenCalledExactlyOnceWith(downloads[0]?.id, directory);
  });

  it('limits the speed of one download, by the app alone (#42)', async () => {
    const limit = vi.spyOn(manager, 'limitSpeed');
    const { data: downloads } = (await (
      await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ urls: ['https://a.test/x.zip'] }),
      })
    ).json()) as { data: { id: string }[] };
    const put = (token: string, speedLimitBytesPerSecond?: unknown) =>
      call(`/downloads/${downloads[0]?.id ?? ''}/speed-limit`, {
        method: 'PUT',
        token,
        body: JSON.stringify({ speedLimitBytesPerSecond }),
      });

    expect((await put(EXTENSION_TOKEN, null)).status).toBe(403);
    // Below one read a second, not a whole number, and none named at all.
    for (const wrong of [1, 100_000.5, '1 MB', undefined]) {
      expect((await put(APP_TOKEN, wrong)).status).toBe(400);
    }
    expect(limit).not.toHaveBeenCalled();
    const answer = await put(APP_TOKEN, 262_144);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ data: { speedLimitBytesPerSecond: 262_144 } });
    expect((await put(APP_TOKEN, null)).status).toBe(200);
  });

  it('takes the place of the browser’s download only when Scia reaches the same file (#207)', async () => {
    const reaches = vi.spyOn(manager, 'reaches').mockResolvedValue(false);
    const download = { url: 'https://a.test/x.zip', totalBytes: 5000 };
    const take = (body: object) =>
      call('/downloads/take', {
        method: 'POST',
        token: EXTENSION_TOKEN,
        body: JSON.stringify(body),
      });

    expect((await take(download)).status).toBe(409);
    expect((await take({ url: download.url })).status).toBe(400);
    expect(manager.snapshot().downloads).toEqual([]);
    expect(reaches.mock.calls).toEqual([[download]]);

    reaches.mockResolvedValue(true);
    expect((await take(download)).status).toBe(201);
    expect(manager.snapshot().downloads).toHaveLength(1);
  });

  it('gives a download taken from the browser the name the browser had for it (#756)', async () => {
    vi.spyOn(manager, 'reaches').mockResolvedValue(true);
    const nameOf = async (fileName?: string) => {
      const answer = await call('/downloads/take', {
        method: 'POST',
        token: EXTENSION_TOKEN,
        body: JSON.stringify({ url: 'https://a.test/2024-6f25.pdf', totalBytes: 5000, fileName }),
      });
      const { data } = (await answer.json()) as { data: { fileName: string }[] };
      return data[0]?.fileName;
    };

    expect(await nameOf('Hacker Journal_293.pdf')).toBe('Hacker Journal_293.pdf');
    expect(await nameOf('C:\\Windows\\..\\a:b?.pdf')).toBe('a_b_.pdf');
    // One that names nothing, and an extension of before, which says none.
    expect(await nameOf('..')).toBe('2024-6f25.pdf');
    expect(await nameOf()).toBe('2024-6f25.pdf');
  });

  it('refuses what is not an http address', async () => {
    for (const urls of [[], ['file:///etc/passwd'], ['javascript:alert(1)'], 'https://a.test']) {
      const response = await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ urls }),
      });
      expect(response.status).toBe(400);
    }
  });

  it('answers 404 for a download it does not have and 409 for a move it cannot make', async () => {
    expect((await call('/downloads/nope/pause', { method: 'POST', token: APP_TOKEN })).status).toBe(
      404,
    );
    const added = (await (
      await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ urls: ['https://example.com/a.zip'] }),
      })
    ).json()) as { data: { id: string }[] };
    const id = added.data[0]!.id;

    const paused = await call(`/downloads/${id}/pause`, { method: 'POST', token: APP_TOKEN });
    expect(paused.status).toBe(200);
    const pausedTwice = await call(`/downloads/${id}/pause`, { method: 'POST', token: APP_TOKEN });
    expect(pausedTwice.status).toBe(409);
    expect(await codeOf(pausedTwice)).toBe(ApiErrorCode.Conflict);
  });

  it('answers 409 for a removal the engine refuses as it stops, alone or in a list (#403)', async () => {
    const stopping = new ManagerError(ManagerRefusal.Conflict, 'Scia is stopping.');
    vi.spyOn(manager, 'remove').mockRejectedValue(stopping);
    vi.spyOn(manager, 'removeMany').mockRejectedValue(stopping);
    const [id] = await addedIds(1);

    const alone = await call(`/downloads/${id!}`, { method: 'DELETE', token: APP_TOKEN });
    const listed = await call('/downloads/remove', {
      method: 'POST',
      token: APP_TOKEN,
      body: JSON.stringify({ ids: [id] }),
    });

    for (const response of [alone, listed]) {
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe(ApiErrorCode.Conflict);
    }
  });

  it('takes the finished downloads it is named off the list for the app alone, in one request (#215)', async () => {
    const clear = vi.spyOn(manager, 'clearCompleted');
    const [id] = await addedIds(1);
    const clearAll = (token?: string, body: unknown = { ids: [id] }) =>
      call('/downloads/clear-completed', {
        method: 'POST',
        body: JSON.stringify(body),
        ...(token === undefined ? {} : { token }),
      });

    expect((await clearAll()).status).toBe(401);
    expect((await clearAll(EXTENSION_TOKEN)).status).toBe(403);
    // It takes what it is told the person counted (#329), never whatever is completed by now.
    const unnamed = await clearAll(APP_TOKEN, {});
    expect(unnamed.status).toBe(400);
    expect(await codeOf(unnamed)).toBe(ApiErrorCode.InvalidRequest);
    expect(clear).not.toHaveBeenCalled();
    const cleared = await clearAll(APP_TOKEN);
    expect(cleared.status).toBe(204);
    expect(await cleared.text()).toBe('');
    expect(clear).toHaveBeenCalledExactlyOnceWith([id]);
    // A download that is not finished stays.
    const listed = (await (await call('/downloads', { token: APP_TOKEN })).json()) as {
      data: { id: string }[];
    };
    expect(listed.data.map((download) => download.id)).toEqual([id]);
  });

  it('pauses everything and resumes it for the app alone, and says how many downloads (#648)', async () => {
    const all = (action: string, token?: string) =>
      call(`/downloads/${action}`, { method: 'POST', ...(token === undefined ? {} : { token }) });
    await addedIds(2);

    for (const action of ['pause-all', 'resume-all']) {
      expect((await all(action)).status).toBe(401);
      expect((await all(action, EXTENSION_TOKEN)).status).toBe(403);
    }
    expect(manager.snapshot().paused).toBe(false);

    const paused = await all('pause-all', APP_TOKEN);
    expect(paused.status).toBe(200);
    expect(await paused.json()).toEqual({ data: { count: 2 } });
    expect(manager.snapshot().paused).toBe(true);
    // Said beside the list too: main asks both at once when the window closes (#654).
    expect(await (await call('/downloads', { token: APP_TOKEN })).json()).toMatchObject({
      data: [{ status: 'paused' }, { status: 'paused' }],
      paused: true,
    });
    // The extension's link waits with the others.
    const sent = await call('/downloads', {
      method: 'POST',
      token: EXTENSION_TOKEN,
      body: JSON.stringify({ urls: ['https://example.com/sent.zip'] }),
    });
    expect(await sent.json()).toMatchObject({ data: [{ status: 'paused' }] });

    const resumed = await all('resume-all', APP_TOKEN);
    expect(await resumed.json()).toEqual({ data: { count: 3 } });
    expect(manager.snapshot().paused).toBe(false);
  });

  // The page's group actions, and #411's on the rows chosen (#214).
  describe('many downloads in one request', () => {
    const ACTIONS = ['start', 'start-now', 'pause', 'resume', 'retry', 'remove'] as const;

    function act(action: string, body: unknown, token?: string) {
      return call(`/downloads/${action}`, {
        method: 'POST',
        ...(token === undefined ? {} : { token }),
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    }

    it('acts for the app alone', async () => {
      const spies = [
        vi.spyOn(manager, 'startMany'),
        vi.spyOn(manager, 'startNowMany'),
        vi.spyOn(manager, 'pauseMany'),
        vi.spyOn(manager, 'resumeMany'),
        vi.spyOn(manager, 'retryMany'),
        vi.spyOn(manager, 'removeMany'),
      ];

      for (const action of ACTIONS) {
        expect((await act(action, { ids: ['a'] })).status).toBe(401);
        const refused = await act(action, { ids: ['a'] }, EXTENSION_TOKEN);
        expect(refused.status).toBe(403);
        expect(await codeOf(refused)).toBe(ApiErrorCode.Forbidden);
      }
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    });

    it('refuses a body that is not a list of ids', async () => {
      for (const action of ACTIONS) {
        for (const body of [undefined, {}, { ids: [] }, { ids: [1] }, { ids: [''] }, '{ids:']) {
          const response = await call(`/downloads/${action}`, {
            method: 'POST',
            token: APP_TOKEN,
            ...(body === undefined
              ? {}
              : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
          });
          expect(response.status, `${action} ${JSON.stringify(body)}`).toBe(400);
          expect(await codeOf(response)).toBe(ApiErrorCode.InvalidRequest);
        }
      }
    });

    it('pauses, resumes and removes the listed downloads, and says how many', async () => {
      const ids = await addedIds(2);

      const paused = await act('pause', { ids: [...ids, 'nope'] }, APP_TOKEN);
      expect(paused.status).toBe(200);
      expect(await paused.json()).toEqual({ data: { count: 2 } });
      expect(manager.snapshot().downloads.map((download) => download.status)).toEqual([
        'paused',
        'paused',
      ]);

      const retried = await act('retry', { ids }, APP_TOKEN);
      expect(await retried.json()).toEqual({ data: { count: 0 } });

      const resumed = await act('resume', { ids: [ids[0]] }, APP_TOKEN);
      expect(await resumed.json()).toEqual({ data: { count: 1 } });

      const removed = await act('remove', { ids }, APP_TOKEN);
      expect(removed.status).toBe(200);
      expect(await removed.json()).toEqual({ data: { count: 2, unfinished: 2 } });
      expect(manager.snapshot().downloads).toEqual([]);
    });

    it('starts the listed downloads, and says how many (#411)', async () => {
      const startMany = vi.spyOn(manager, 'startMany').mockReturnValue(2);

      const started = await act('start', { ids: ['a', 'b', 'nope'] }, APP_TOKEN);

      expect(started.status).toBe(200);
      expect(await started.json()).toEqual({ data: { count: 2 } });
      expect(startMany).toHaveBeenCalledWith(['a', 'b', 'nope']);
    });

    it('starts the listed queued downloads now, and says which went back to the queue (#492)', async () => {
      const startNowMany = vi
        .spyOn(manager, 'startNowMany')
        .mockResolvedValue({ count: 1, sentBack: ['running'] });

      const started = await act('start-now', { ids: ['a', 'b', 'nope'] }, APP_TOKEN);

      expect(started.status).toBe(200);
      expect(await started.json()).toEqual({ data: { count: 1, sentBack: ['running'] } });
      expect(startNowMany).toHaveBeenCalledWith(['a', 'b', 'nope']);
    });

    // The same requests act on the whole list for #411: no bound, or the page would split one.
    it('takes as many ids as a magnet has files at most', async () => {
      const ids = Array.from({ length: MAGNET_FILES_AT_MOST }, (_, n) => `made-up-${String(n)}`);

      for (const action of ['start', 'pause', 'resume', 'retry'] as const) {
        const response = await act(action, { ids }, APP_TOKEN);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ data: { count: 0 } });
      }
      const removed = await act('remove', { ids }, APP_TOKEN);
      expect(await removed.json()).toEqual({ data: { count: 0, unfinished: 0 } });
    });
  });

  describe('one queued download started now (#492)', () => {
    const startNow = (id: string, token?: string) =>
      call(`/downloads/${id}/start-now`, {
        method: 'POST',
        ...(token === undefined ? {} : { token }),
      });

    it('starts it for the app alone', async () => {
      const spy = vi.spyOn(manager, 'startNow');

      expect((await startNow('a')).status).toBe(401);
      const refused = await startNow('a', EXTENSION_TOKEN);
      expect(refused.status).toBe(403);
      expect(await codeOf(refused)).toBe(ApiErrorCode.Forbidden);
      expect(spy).not.toHaveBeenCalled();
    });

    it('says what started and what went back to the queue', async () => {
      const spy = vi.spyOn(manager, 'startNow').mockResolvedValue({ count: 1, sentBack: ['b'] });

      const started = await startNow('a', APP_TOKEN);

      expect(started.status).toBe(200);
      expect(await started.json()).toEqual({ data: { count: 1, sentBack: ['b'] } });
      expect(spy).toHaveBeenCalledWith('a');
    });

    it('refuses a download it does not know, and one that is not queued', async () => {
      const [id] = await addedIds(1);
      await manager.pause(id!);

      const unknown = await startNow('nope', APP_TOKEN);
      expect(unknown.status).toBe(404);
      expect(await codeOf(unknown)).toBe(ApiErrorCode.NotFound);
      const paused = await startNow(id!, APP_TOKEN);
      expect(paused.status).toBe(409);
      expect(await codeOf(paused)).toBe(ApiErrorCode.Conflict);
    });
  });

  // Main opens a group's folder by its id: the page never sends a path (#214).
  describe('the trash of downloads (#491)', () => {
    const plan = {
      files: [{ id: 'a', path: '/downloads/a.bin' }],
      folders: [{ path: '/downloads/Course', subfolders: [] }],
    };

    it('is for the app alone, refuses a body that is not a list of ids, and answers the plan', async () => {
      const trashPlan = vi.spyOn(manager, 'trashPlan').mockResolvedValue(plan);
      const trash = (body: unknown, token?: string) =>
        call('/downloads/trash', {
          method: 'POST',
          ...(token === undefined ? {} : { token }),
          body: typeof body === 'string' ? body : JSON.stringify(body),
        });

      expect((await trash({ ids: ['a'] })).status).toBe(401);
      expect((await trash({ ids: ['a'] }, EXTENSION_TOKEN)).status).toBe(403);
      for (const body of [{}, { ids: [] }, { ids: [1] }, '{ids:']) {
        const refused = await trash(body, APP_TOKEN);
        expect(refused.status).toBe(400);
        expect(await codeOf(refused)).toBe(ApiErrorCode.InvalidRequest);
      }
      expect(trashPlan).not.toHaveBeenCalled();

      const answered = await trash({ ids: ['a'] }, APP_TOKEN);
      expect(answered.status).toBe(200);
      expect(((await answered.json()) as { data: unknown }).data).toEqual(plan);
    });
  });

  describe("a group's folder", () => {
    it('is given to the app alone, and is not found for a group the engine does not have', async () => {
      expect((await call('/groups/nope/folder')).status).toBe(401);
      expect((await call('/groups/nope/folder', { token: EXTENSION_TOKEN })).status).toBe(403);
      const unknown = await call('/groups/nope/folder', { token: APP_TOKEN });
      expect(unknown.status).toBe(404);
      expect(await codeOf(unknown)).toBe(ApiErrorCode.NotFound);
    });

    it('is the folder the engine keeps for the group', async () => {
      await call('/downloads', {
        method: 'POST',
        token: APP_TOKEN,
        body: JSON.stringify({ urls: ['https://example.com/a.zip', 'https://example.com/b.zip'] }),
      });
      await manager.close();
      const statePath = join(folder.path, 'state.json');
      const directory = join(folder.path, 'downloads', 'Course');
      const state = JSON.parse(await readFile(statePath, 'utf8')) as {
        downloads: { group: string | null }[];
        groups: unknown[];
      };
      state.downloads[0]!.group = 'g1';
      state.downloads[1]!.group = 'g2';
      state.groups = [
        { id: 'g1', name: 'Holidays', directory: join(folder.path, 'downloads', 'Holidays') },
        { id: 'g2', name: 'Course', directory },
      ];
      await writeFile(statePath, JSON.stringify(state));
      manager = await DownloadManager.open({
        source: silentSource,
        store: new JsonStateStore(statePath),
        defaultDirectory: join(folder.path, 'downloads'),
        logger: silentLogger,
      });
      app = appOf(manager);

      const response = await call('/groups/g2/folder', { token: APP_TOKEN });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { directory } });
    });
  });

  // The page could once ask a removal to delete a finished file: no removal does now (#214).
  it('removes a download by its id alone, whatever the query asks', async () => {
    const remove = vi.spyOn(manager, 'remove');
    const [id] = await addedIds(1);

    const response = await call(`/downloads/${id!}?deleteFile=true`, {
      method: 'DELETE',
      token: APP_TOKEN,
    });

    expect(response.status).toBe(204);
    expect(remove).toHaveBeenCalledWith(id);
    expect(remove.mock.calls[0]).toHaveLength(1);
  });

  it('gives the pairing of the extension to the app only', async () => {
    const response = await call('/extension/pairing', { token: APP_TOKEN });

    expect(await response.json()).toEqual({
      data: { token: EXTENSION_CODE, port: DEFAULT_API_PORT },
    });
  });

  it('takes a new download folder from the app alone, and only one it can use', async () => {
    const wanted = join(folder.path, 'elsewhere');
    const put = (token: string | undefined, body: unknown) =>
      call('/settings/download-directory', {
        method: 'PUT',
        ...(token === undefined ? {} : { token }),
        body: JSON.stringify(body),
      });

    expect((await put(undefined, { directory: wanted })).status).toBe(401);
    expect((await put(EXTENSION_TOKEN, { directory: wanted })).status).toBe(403);
    for (const refused of [{ directory: 'elsewhere' }, { directory: '' }, {}]) {
      const response = await put(APP_TOKEN, refused);
      expect(response.status, JSON.stringify(refused)).toBe(400);
      expect(await codeOf(response)).toBe('INVALID_REQUEST');
    }

    const changed = await put(APP_TOKEN, { directory: wanted });
    expect(changed.status).toBe(200);
    expect(
      ((await changed.json()) as { data: { downloadDirectory: string } }).data.downloadDirectory,
    ).toBe(wanted);
    expect(manager.settings().downloadDirectory).toBe(wanted);
  });

  it('does not let the page name a folder among the settings it changes', async () => {
    const before = manager.settings().downloadDirectory;

    await call('/settings', {
      method: 'PATCH',
      token: APP_TOKEN,
      body: JSON.stringify({ downloadDirectory: join(folder.path, 'elsewhere') }),
    });

    expect(manager.settings().downloadDirectory).toBe(before);
  });

  it('takes a speed limit above its floor, or none', async () => {
    const patch = (speedLimitBytesPerSecond: unknown) =>
      call('/settings', {
        method: 'PATCH',
        token: APP_TOKEN,
        body: JSON.stringify({ speedLimitBytesPerSecond }),
      });
    const limitOf = async (response: Response) =>
      ((await response.json()) as { data: { speedLimitBytesPerSecond: number | null } }).data
        .speedLimitBytesPerSecond;

    expect(await limitOf(await call('/settings', { token: APP_TOKEN }))).toBeNull();
    const floor = SETTINGS_LIMITS.speedLimitBytesPerSecond.min;
    for (const refused of [floor - 1, 1024 * 1024 + 0.5, -1, 'fast']) {
      expect((await patch(refused)).status, String(refused)).toBe(400);
    }
    expect(await limitOf(await patch(floor))).toBe(floor);
    expect(await limitOf(await patch(1024 * 1024))).toBe(1024 * 1024);
    expect(await limitOf(await patch(null))).toBeNull();
  });

  it('keeps the settings inside their limits', async () => {
    const tooMany = await call('/settings', {
      method: 'PATCH',
      token: APP_TOKEN,
      body: JSON.stringify({ connectionsPerDownload: 64 }),
    });
    expect(tooMany.status).toBe(400);

    const changed = await call('/settings', {
      method: 'PATCH',
      token: APP_TOKEN,
      body: JSON.stringify({ connectionsPerDownload: 4 }),
    });
    expect(
      ((await changed.json()) as { data: { connectionsPerDownload: number } }).data,
    ).toMatchObject({ connectionsPerDownload: 4 });
  });

  it('keeps the betas switch off until the person turns it on, and takes only a yes or a no', async () => {
    const betasOf = async (response: Response) =>
      ((await response.json()) as { data: { betaUpdates: unknown } }).data.betaUpdates;
    const turn = (betaUpdates: unknown) =>
      call('/settings', {
        method: 'PATCH',
        token: APP_TOKEN,
        body: JSON.stringify({ betaUpdates }),
      });

    expect(await betasOf(await call('/settings', { token: APP_TOKEN }))).toBe(false);
    for (const refused of ['true', 1, null]) {
      expect((await turn(refused)).status, String(refused)).toBe(400);
    }
    expect(await betasOf(await turn(true))).toBe(true);
    expect(await betasOf(await call('/settings', { token: APP_TOKEN }))).toBe(true);
    expect(await betasOf(await turn(false))).toBe(false);
  });

  describe('the two other ways to add a pasted link (#757)', () => {
    const post = (path: string, body: object, token = APP_TOKEN) =>
      call(path, { method: 'POST', token, body: JSON.stringify(body) });
    const urls = ['https://example.com/a.zip'];
    const MAGNET = `magnet:?xt=urn:btih:${'b'.repeat(40)}`;

    it('takes a folder from the app alone, and never says its path', async () => {
      const films = join(folder.path, 'films');

      expect((await post('/folders', { directory: films }, EXTENSION_TOKEN)).status).toBe(403);
      expect((await post('/folders', { directory: 'films' })).status).toBe(400);
      expect((await post('/folders', {})).status).toBe(400);
      const taken = await post('/folders', { directory: films });

      expect(taken.status).toBe(201);
      expect(await taken.json()).toEqual({ data: { id: expect.any(String) as string } });
    });

    it('adds links and magnets into the folder chosen, and refuses one that was not', async () => {
      const films = join(folder.path, 'films');
      const { data } = (await (await post('/folders', { directory: films })).json()) as {
        data: { id: string };
      };

      expect((await post('/downloads', { urls, folder: data.id })).status).toBe(201);
      expect((await post('/magnets', { magnets: [MAGNET], folder: data.id })).status).toBe(201);
      expect(manager.snapshot().downloads.map(({ directory }) => directory)).toEqual([films]);
      for (const answer of [
        await post('/downloads', { urls, folder: films }),
        await post('/magnets', { magnets: [MAGNET], folder: 'another' }),
      ]) {
        expect(answer.status).toBe(409);
      }
      expect(manager.snapshot().downloads).toHaveLength(1);
    });

    it('adds links without starting them', async () => {
      const answer = await post('/downloads', { urls, start: false });

      expect(answer.status).toBe(201);
      expect(manager.snapshot().downloads.map(({ status }) => status)).toEqual(['ready']);
    });
  });

  describe('the links of the clipboard', () => {
    const offer = (urls: unknown, token = APP_TOKEN) =>
      call('/downloads/offered', { method: 'POST', token, body: JSON.stringify({ urls }) });
    const dataOf = async <T>(response: Response) => ((await response.json()) as { data: T }).data;

    it('adds, for the app alone, the files among the links main read, ready and not started', async () => {
      const response = await offer(['https://example.com/a.zip', 'https://example.com/blog/post']);

      expect(response.status).toBe(200);
      const added = await dataOf<{ fileName: string; status: string }[]>(response);
      expect(added).toEqual([expect.objectContaining({ fileName: 'a.zip', status: 'ready' })]);
      expect((await offer(['https://example.com/b.zip'], EXTENSION_TOKEN)).status).toBe(403);
    });

    it('answers an offer with nothing to take with an empty list', async () => {
      const response = await offer(['https://example.com/photo.jpg']);

      expect(response.status).toBe(200);
      expect(await dataOf(response)).toEqual([]);
    });

    it('refuses what is not a list of http addresses', async () => {
      const tooMany = Array.from({ length: 201 }, (_, n) => `https://example.com/${String(n)}.zip`);
      for (const urls of [[], ['file:///c:/a.zip'], 'https://example.com/a.zip', tooMany]) {
        expect((await offer(urls)).status).toBe(400);
      }
    });

    it('starts a ready download for the app alone, and nothing that is not ready', async () => {
      const [ready] = await dataOf<{ id: string }[]>(await offer(['https://example.com/a.zip']));
      const start = (id: string, token = APP_TOKEN) =>
        call(`/downloads/${id}/start`, { method: 'POST', token });

      expect((await start(ready!.id, EXTENSION_TOKEN)).status).toBe(403);
      const started = await start(ready!.id);
      expect(started.status).toBe(200);
      expect((await dataOf<{ status: string }>(started)).status).not.toBe('ready');
      const again = await start(ready!.id);
      expect(again.status).toBe(409);
      expect(await codeOf(again)).toBe(ApiErrorCode.Conflict);
      expect((await start('nope')).status).toBe(404);
    });

    it('starts every ready download at once, for the app alone', async () => {
      await offer(['https://example.com/a.zip', 'https://example.com/b.zip']);
      const startAll = (token = APP_TOKEN) =>
        call('/downloads/start-ready', { method: 'POST', token });

      expect((await startAll(EXTENSION_TOKEN)).status).toBe(403);
      const started = await startAll();
      expect(started.status).toBe(200);
      expect((await dataOf<{ fileName: string }[]>(started)).map((d) => d.fileName)).toEqual([
        'a.zip',
        'b.zip',
      ]);
      expect(await dataOf(await startAll())).toEqual([]);
    });

    it('keeps the switch off until the person turns it on, and takes only a yes or a no', async () => {
      const switchOf = async (response: Response) =>
        (await dataOf<{ watchClipboard: unknown }>(response)).watchClipboard;
      const turn = (watchClipboard: unknown) =>
        call('/settings', {
          method: 'PATCH',
          token: APP_TOKEN,
          body: JSON.stringify({ watchClipboard }),
        });

      expect(await switchOf(await call('/settings', { token: APP_TOKEN }))).toBe(false);
      for (const refused of ['true', 1, null]) {
        expect((await turn(refused)).status, String(refused)).toBe(400);
      }
      expect(await switchOf(await turn(true))).toBe(true);
      expect(await switchOf(await turn(false))).toBe(false);
    });
  });

  describe('magnets', () => {
    const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=films`;
    const add = (magnets: unknown, token = APP_TOKEN) =>
      call('/magnets', { method: 'POST', token, body: JSON.stringify({ magnets }) });
    const dataOf = async <T>(response: Response) => ((await response.json()) as { data: T }).data;

    it('takes the magnets main read on the clipboard from the app alone, and none with no service connected', async () => {
      const offer = (magnets: unknown, token = APP_TOKEN) =>
        call('/magnets/offered', { method: 'POST', token, body: JSON.stringify({ magnets }) });

      expect((await offer([MAGNET], EXTENSION_TOKEN)).status).toBe(403);
      const refused = await offer(['https://example.com/a.zip']);
      expect(refused.status).toBe(400);
      expect(await codeOf(refused)).toBe(ApiErrorCode.InvalidRequest);
      // No service is connected here: a copied magnet is left out, as a page that is no file is.
      const response = await offer([MAGNET]);

      expect(response.status).toBe(200);
      expect(await dataOf(response)).toEqual([]);
      expect(manager.snapshot().magnets).toEqual([]);
    });

    it('takes magnets, and says what it has of each, never the magnet', async () => {
      const response = await add([MAGNET]);

      expect(response.status).toBe(201);
      const [added] = await dataOf<Record<string, unknown>[]>(response);
      expect(added).toMatchObject({ name: 'films', status: 'sending', failure: null });
      expect(JSON.stringify(added)).not.toContain('a'.repeat(40));
      expect(manager.snapshot().magnets).toHaveLength(1);
    });

    it('refuses what is not a list of magnets, before keeping anything', async () => {
      for (const magnets of [[], ['https://example.com/a.zip'], ['magnet:?dn=x'], 'magnet']) {
        const response = await add(magnets);
        expect(response.status, JSON.stringify(magnets)).toBe(400);
        expect(await codeOf(response)).toBe(ApiErrorCode.InvalidRequest);
      }
      expect(manager.snapshot().magnets).toEqual([]);
    });

    // The page cuts a paste into requests of this many (#142): an add takes as many, and no more.
    it('takes as many magnets in one add as a request holds, and refuses one more', async () => {
      const magnets = (count: number) =>
        Array.from(
          { length: count },
          (_, n) => `magnet:?xt=urn:btih:${n.toString(16).padStart(40, '0')}`,
        );

      const refused = await add(magnets(MAX_URLS_PER_REQUEST + 1));

      expect(refused.status).toBe(400);
      expect(await codeOf(refused)).toBe(ApiErrorCode.InvalidRequest);
      expect(manager.snapshot().magnets).toEqual([]);
      expect((await add(magnets(MAX_URLS_PER_REQUEST))).status).toBe(201);
      expect(manager.snapshot().magnets).toHaveLength(MAX_URLS_PER_REQUEST);
    });

    it('takes a .torrent file from the app alone, its bytes the body, and is one row for one torrent (#597)', async () => {
      const send = (token: string | undefined, body: Uint8Array<ArrayBuffer>) =>
        call('/magnets/torrents', {
          method: 'POST',
          body,
          ...(token === undefined ? {} : { token }),
        });
      const file = new Uint8Array(torrentOf('Holiday films'));
      expect((await send(undefined, file)).status).toBe(401);
      expect((await send(EXTENSION_TOKEN, file)).status).toBe(403);
      expect(manager.snapshot().magnets).toEqual([]);

      const taken = await send(APP_TOKEN, file);

      expect(taken.status).toBe(201);
      const { data } = (await taken.json()) as { data: Magnet };
      expect(magnetSchema.parse(data)).toMatchObject({ name: 'Holiday films' });
      expect(JSON.stringify(data)).not.toContain(hashOfTorrent(torrentOf('Holiday films')));
      const again = await send(APP_TOKEN, file);
      expect(again.status).toBe(200);
      expect(await again.json()).toMatchObject({ data: { id: data.id } });
      expect(manager.snapshot().magnets).toHaveLength(1);
    });

    it('refuses a file that is not a torrent, and one past the most bytes of one, each with its code (#597)', async () => {
      const send = (body: string | Uint8Array<ArrayBuffer>) =>
        call('/magnets/torrents', { method: 'POST', token: APP_TOKEN, body });

      for (const body of ['', 'not a torrent']) {
        const refused = await send(body);
        expect(refused.status).toBe(422);
        expect(await refused.json()).toMatchObject({ error: { code: 'NOT_A_TORRENT' } });
      }
      const refused = await send(new Uint8Array(TORRENT_MOST_BYTES + 1));
      expect(refused.status).toBe(413);
      expect(await refused.json()).toMatchObject({ error: { code: 'TORRENT_TOO_LARGE' } });
      expect(manager.snapshot().magnets).toEqual([]);
    });

    it('lets the app alone stop waiting for a magnet, and try again one that failed', async () => {
      const [added] = await dataOf<{ id: string }[]>(await add([MAGNET]));
      const id = added?.id ?? '';
      // Only one that failed is tried again: it is still being sent, at the same instant.
      expect(
        (await call(`/magnets/${id}/retry`, { method: 'POST', token: APP_TOKEN })).status,
      ).toBe(409);
      // With no service to fetch it, it fails: then it can be tried again.
      await until(() => manager.snapshot().magnets[0]?.status === 'failed');

      expect(
        (await call(`/magnets/${id}/retry`, { method: 'POST', token: EXTENSION_TOKEN })).status,
      ).toBe(403);
      const retried = await call(`/magnets/${id}/retry`, { method: 'POST', token: APP_TOKEN });
      expect(retried.status).toBe(200);
      expect(await dataOf<{ status: string }>(retried)).toMatchObject({ status: 'sending' });

      expect(
        (await call(`/magnets/${id}`, { method: 'DELETE', token: EXTENSION_TOKEN })).status,
      ).toBe(403);
      expect((await call(`/magnets/${id}`, { method: 'DELETE', token: APP_TOKEN })).status).toBe(
        204,
      );
      expect(manager.snapshot().magnets).toEqual([]);
      expect((await call(`/magnets/${id}`, { method: 'DELETE', token: APP_TOKEN })).status).toBe(
        404,
      );
    });

    // The selection's Retry and Remove on the magnets chosen (#411).
    describe('many in one request', () => {
      const ACTIONS = ['retry', 'remove'] as const;
      const actOn = (action: string, body: unknown, token?: string) =>
        call(`/magnets/${action}`, {
          method: 'POST',
          ...(token === undefined ? {} : { token }),
          ...(body === undefined
            ? {}
            : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
        });

      it('acts for the app alone', async () => {
        const spies = [vi.spyOn(manager, 'retryMagnets'), vi.spyOn(manager, 'removeMagnets')];

        for (const action of ACTIONS) {
          expect((await actOn(action, { ids: ['a'] })).status).toBe(401);
          const refused = await actOn(action, { ids: ['a'] }, EXTENSION_TOKEN);
          expect(refused.status).toBe(403);
          expect(await codeOf(refused)).toBe(ApiErrorCode.Forbidden);
        }
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      });

      it('refuses a body that is not a list of ids', async () => {
        for (const action of ACTIONS) {
          for (const body of [undefined, {}, { ids: [] }, { ids: [1] }, { ids: [''] }, '{ids:']) {
            const response = await actOn(action, body, APP_TOKEN);
            expect(response.status, `${action} ${JSON.stringify(body)}`).toBe(400);
            expect(await response.json()).toEqual({
              error: { code: ApiErrorCode.InvalidRequest, message: 'Give one or more magnet ids.' },
            });
          }
        }
      });

      it('retries and removes the listed magnets, and says how many', async () => {
        const retryMagnets = vi.spyOn(manager, 'retryMagnets').mockReturnValue(2);
        const removeMagnets = vi.spyOn(manager, 'removeMagnets').mockReturnValue(3);

        const retried = await actOn('retry', { ids: ['a', 'b', 'nope'] }, APP_TOKEN);
        expect(retried.status).toBe(200);
        expect(await retried.json()).toEqual({ data: { count: 2 } });
        expect(retryMagnets).toHaveBeenCalledWith(['a', 'b', 'nope']);

        const removed = await actOn('remove', { ids: ['a', 'b', 'c'] }, APP_TOKEN);
        expect(removed.status).toBe(200);
        expect(await removed.json()).toEqual({ data: { count: 3 } });
        expect(removeMagnets).toHaveBeenCalledWith(['a', 'b', 'c']);
      });

      it('takes as many ids as a magnet has files at most', async () => {
        const ids = Array.from({ length: MAGNET_FILES_AT_MOST }, (_, n) => `made-up-${String(n)}`);

        for (const action of ACTIONS) {
          const response = await actOn(action, { ids }, APP_TOKEN);
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({ data: { count: 0 } });
        }
      });
    });

    describe('of the account (#138)', () => {
      // What a service connected with a key says of its account: the port, in place of AllDebrid.
      const states: MagnetState[] = [
        {
          id: 7,
          name: 'Holiday films',
          size: 100,
          downloaded: 100,
          bytesPerSecond: 0,
          addedAt: 1_700_000_000,
          stage: 'ready',
        },
        {
          id: 8,
          name: 'Concert',
          size: 0,
          downloaded: 0,
          bytesPerSecond: 0,
          addedAt: null,
          stage: 'fetching',
        },
      ];
      let served: DownloadManager | undefined;
      afterEach(async () => {
        await served?.close();
        served = undefined;
      });
      async function withService(
        read: () => Promise<MagnetState[]> = () => Promise.resolve(states),
      ): Promise<Hono> {
        served = await DownloadManager.open({
          source: silentSource,
          store: new JsonStateStore(join(folder.path, 'served.json')),
          defaultDirectory: join(folder.path, 'downloads'),
          logger: silentLogger,
          magnetPollMs: 60_000,
          magnets: {
            hasService: () => true,
            send: () => Promise.resolve([]),
            sendTorrent: () => Promise.reject(new Error('Not asked here.')),
            states: read,
            files: () => Promise.resolve(new Map()),
            deleteMagnet: (id) => Promise.resolve(id === 7 ? null : AccountMagnetRefusal.Gone),
            restartMagnet: () => Promise.resolve(AccountMagnetRefusal.NotFailed),
          },
        });
        return createApp({
          manager: served,
          integrations,
          apiToken: APP_TOKEN,
          extensionCode: EXTENSION_CODE,
          sessions: SESSIONS,
          version: '1.2.3',
          port: () => DEFAULT_API_PORT,
          staticDir: undefined,
          logger: silentLogger,
        });
      }
      const ask = (on: Hono, path: string, init: { method?: string; token: string }) =>
        on.request(`${ORIGIN}${API_PREFIX}${path}`, {
          method: init.method ?? 'GET',
          headers: { authorization: `Bearer ${init.token}` },
        });

      it("lists the account's magnets for the app alone, and says a service is needed when none is connected", async () => {
        const none = await call('/magnets/account', { token: APP_TOKEN });
        expect(none.status).toBe(409);
        expect(await codeOf(none)).toBe(ApiErrorCode.ServiceNeeded);
        const on = await withService();

        expect((await ask(on, '/magnets/account', { token: EXTENSION_TOKEN })).status).toBe(403);
        const listed = await ask(on, '/magnets/account', { token: APP_TOKEN });

        expect(listed.status).toBe(200);
        expect(await dataOf(listed)).toEqual([
          {
            id: 7,
            name: 'Holiday films',
            stage: 'ready',
            totalBytes: 100,
            downloadedBytes: 100,
            bytesPerSecond: 0,
            addedAt: '2023-11-14T22:13:20.000Z',
          },
          {
            id: 8,
            name: 'Concert',
            stage: 'fetching',
            totalBytes: null,
            downloadedBytes: 0,
            bytesPerSecond: 0,
            addedAt: null,
          },
        ]);
      });

      const change = (on: Hono, what: string, body: unknown, token = APP_TOKEN) =>
        on.request(`${ORIGIN}${API_PREFIX}/magnets/account/${what}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });

      it('says an account that is not premium is not', async () => {
        const on = await withService(() =>
          Promise.reject(
            new ServiceError(IntegrationId.AllDebrid, UnlockFailure.NotPremium, 'not premium'),
          ),
        );

        const refused = await ask(on, '/magnets/account', { token: APP_TOKEN });
        const taken = await change(on, 'take', { ids: [7] });

        for (const response of [refused, taken]) {
          expect(response.status).toBe(422);
          expect(await codeOf(response)).toBe(ApiErrorCode.NotPremium);
        }
      });

      it('takes magnets of the account, deletes them and starts them again, for the app alone', async () => {
        const on = await withService();

        for (const what of ['delete', 'restart', 'take']) {
          const none = await change(app, what, { ids: [7] });
          expect(none.status).toBe(409);
          expect(await codeOf(none)).toBe(ApiErrorCode.ServiceNeeded);
          expect((await change(on, what, { ids: [7] }, EXTENSION_TOKEN)).status).toBe(403);
          for (const body of [
            null,
            {},
            { ids: [] },
            { ids: ['7'] },
            { ids: [0] },
            { ids: [1.5] },
          ]) {
            const refused = await change(on, what, body);
            expect(refused.status, JSON.stringify(body)).toBe(400);
            expect(await codeOf(refused)).toBe(ApiErrorCode.InvalidRequest);
          }
        }
        const deleted = await change(on, 'delete', { ids: [7, 9] });
        expect(deleted.status).toBe(200);
        expect(await dataOf(deleted)).toEqual([
          { id: 7, refusal: null },
          { id: 9, refusal: 'GONE' },
        ]);
        expect(await dataOf(await change(on, 'restart', { ids: [8] }))).toEqual([
          { id: 8, refusal: 'NOT_FAILED' },
        ]);
        expect(await dataOf(await change(on, 'take', { ids: [7, 8, 9] }))).toEqual([
          { id: 7, refusal: null },
          { id: 8, refusal: 'NOT_READY' },
          { id: 9, refusal: 'GONE' },
        ]);
        expect(await dataOf(await change(on, 'take', { ids: [7] }))).toEqual([
          { id: 7, refusal: 'IN_LIST' },
        ]);
      });
    });
  });

  // A link that opens into several files (#181; docs/adr/0025), behind a resolver that answers at
  // once: what the service would say is AllDebrid's client's, proven against it elsewhere.
  describe('links that open into several files', () => {
    const FOLDER = 'https://1fichier.com/dir/Holiday';
    const EMPTY = 'https://1fichier.com/dir/Nothing';
    const dataOf = async <T>(response: Response) => ((await response.json()) as { data: T }).data;
    let bundles: DownloadManager;
    let api: Hono;
    const resolver: LinkResolver = {
      hasService: () => true,
      serviceFor: () => Promise.resolve(undefined),
      unlock: () => Promise.reject(new Error('not here')),
      nameOf: () => Promise.resolve(undefined),
      open: (_service, url) =>
        Promise.resolve(
          url === EMPTY
            ? BundleFailure.Empty
            : {
                files: [
                  { link: 'https://redirect.alldebrid.com/a', name: 'Day 1.mkv', size: 10 },
                  { link: 'https://redirect.alldebrid.com/b', name: 'Day 2.mkv', size: 20 },
                ],
                unavailable: 0,
                leftOut: 0,
              },
        ),
    };

    beforeEach(async () => {
      bundles = await DownloadManager.open({
        source: silentSource,
        store: new JsonStateStore(join(folder.path, 'bundles.json')),
        defaultDirectory: join(folder.path, 'downloads'),
        logger: silentLogger,
        resolver,
      });
      api = createApp({
        manager: bundles,
        integrations,
        apiToken: APP_TOKEN,
        extensionCode: EXTENSION_CODE,
        sessions: SESSIONS,
        version: '1.2.3',
        port: () => DEFAULT_API_PORT,
        staticDir: undefined,
        logger: silentLogger,
      });
    });
    afterEach(async () => {
      await bundles.close();
    });

    const ask = (path: string, init: RequestInit & { token: string }) =>
      api.request(`${ORIGIN}${API_PREFIX}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${init.token}` },
      });
    const add = (urls: string[], token = APP_TOKEN) =>
      ask('/downloads', { method: 'POST', token, body: JSON.stringify({ urls }) });
    const start = (id: string, files: unknown, token = APP_TOKEN) =>
      ask(`/bundles/${id}/start`, { method: 'POST', token, body: JSON.stringify({ files }) });
    const choosing = () => until(() => bundles.snapshot().bundles[0]?.status === 'choosing');

    it('takes such a link from the app or the extension as one whose files wait for a choice, and answers the downloads alone', async () => {
      const added = await add([FOLDER, 'https://example.com/a.zip']);
      const sent = await add([FOLDER], EXTENSION_TOKEN);

      expect(added.status).toBe(201);
      expect(
        (await dataOf<{ fileName: string }[]>(added)).map((download) => download.fileName),
      ).toEqual(['a.zip']);
      expect(sent.status).toBe(201);
      expect(await dataOf(sent)).toEqual([]);
      await until(() => bundles.snapshot().bundles.every((each) => each.status === 'choosing'));
      expect(bundles.snapshot().bundles).toHaveLength(2);
      expect(bundles.snapshot().bundles[0]).toMatchObject({
        name: 'Holiday',
        files: [
          { name: 'Day 1.mkv', size: 10 },
          { name: 'Day 2.mkv', size: 20 },
        ],
      });
    });

    it('starts the files chosen, for the app alone, and answers the downloads they became', async () => {
      await add([FOLDER]);
      await choosing();
      const id = bundles.snapshot().bundles[0]?.id ?? '';

      expect((await start(id, [1], EXTENSION_TOKEN)).status).toBe(403);
      const started = await start(id, [1]);

      expect(started.status).toBe(201);
      expect(
        (await dataOf<{ fileName: string; via: string }[]>(started)).map((each) => [
          each.fileName,
          each.via,
        ]),
      ).toEqual([['Day 2.mkv', 'alldebrid']]);
      expect(bundles.snapshot().bundles).toEqual([]);
      expect((await start(id, [0])).status).toBe(404);
    });

    it('refuses a choice that is none, before it changes anything, and one of a link not waiting for it', async () => {
      await add([FOLDER, EMPTY]);
      await until(() => bundles.snapshot().bundles[1]?.status === 'failed');
      const [waiting, failed] = bundles.snapshot().bundles.map((each) => each.id);

      for (const files of [[], [2], [0, 0], [-1], [0.5], [0, 99], ['0'], 'all', null]) {
        const response = await start(waiting ?? '', files);
        expect(response.status, JSON.stringify(files)).toBe(400);
        expect(await codeOf(response)).toBe(ApiErrorCode.InvalidRequest);
      }
      expect((await start(failed ?? '', [0])).status).toBe(409);
      expect(bundles.snapshot().bundles[0]?.status).toBe('choosing');
      expect(bundles.snapshot().downloads).toEqual([]);
    });

    it('lets the app alone try again one that failed, and forget one', async () => {
      await add([EMPTY]);
      await until(() => bundles.snapshot().bundles[0]?.status === 'failed');
      const id = bundles.snapshot().bundles[0]?.id ?? '';

      expect(
        (await ask(`/bundles/${id}/retry`, { method: 'POST', token: EXTENSION_TOKEN })).status,
      ).toBe(403);
      const retried = await ask(`/bundles/${id}/retry`, { method: 'POST', token: APP_TOKEN });
      expect(retried.status).toBe(200);
      expect(await dataOf<{ status: string }>(retried)).toMatchObject({ status: 'opening' });
      await until(() => bundles.snapshot().bundles[0]?.status === 'failed');

      expect(
        (await ask(`/bundles/${id}`, { method: 'DELETE', token: EXTENSION_TOKEN })).status,
      ).toBe(403);
      expect((await ask(`/bundles/${id}`, { method: 'DELETE', token: APP_TOKEN })).status).toBe(
        204,
      );
      expect(bundles.snapshot().bundles).toEqual([]);
      expect((await ask(`/bundles/${id}`, { method: 'DELETE', token: APP_TOKEN })).status).toBe(
        404,
      );
      expect((await ask(`/bundles/${id}/retry`, { method: 'POST', token: APP_TOKEN })).status).toBe(
        404,
      );
    });

    // The selection's Retry and Remove on the links chosen (#411).
    describe('many in one request', () => {
      const ACTIONS = ['retry', 'remove'] as const;
      const actOn = (action: string, body: unknown, token?: string) =>
        call(`/bundles/${action}`, {
          method: 'POST',
          ...(token === undefined ? {} : { token }),
          ...(body === undefined
            ? {}
            : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
        });

      it('acts for the app alone', async () => {
        const spies = [vi.spyOn(manager, 'retryBundles'), vi.spyOn(manager, 'removeBundles')];

        for (const action of ACTIONS) {
          expect((await actOn(action, { ids: ['a'] })).status).toBe(401);
          const refused = await actOn(action, { ids: ['a'] }, EXTENSION_TOKEN);
          expect(refused.status).toBe(403);
          expect(await codeOf(refused)).toBe(ApiErrorCode.Forbidden);
        }
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      });

      it('refuses a body that is not a list of ids', async () => {
        for (const action of ACTIONS) {
          for (const body of [undefined, {}, { ids: [] }, { ids: [1] }, { ids: [''] }, '{ids:']) {
            const response = await actOn(action, body, APP_TOKEN);
            expect(response.status, `${action} ${JSON.stringify(body)}`).toBe(400);
            expect(await response.json()).toEqual({
              error: { code: ApiErrorCode.InvalidRequest, message: 'Give one or more link ids.' },
            });
          }
        }
      });

      it('retries and removes the listed links, and says how many', async () => {
        const retryBundles = vi.spyOn(manager, 'retryBundles').mockReturnValue(2);
        const removeBundles = vi.spyOn(manager, 'removeBundles').mockReturnValue(3);

        const retried = await actOn('retry', { ids: ['a', 'b', 'nope'] }, APP_TOKEN);
        expect(retried.status).toBe(200);
        expect(await retried.json()).toEqual({ data: { count: 2 } });
        expect(retryBundles).toHaveBeenCalledWith(['a', 'b', 'nope']);

        const removed = await actOn('remove', { ids: ['a', 'b', 'c'] }, APP_TOKEN);
        expect(removed.status).toBe(200);
        expect(await removed.json()).toEqual({ data: { count: 3 } });
        expect(removeBundles).toHaveBeenCalledWith(['a', 'b', 'c']);
      });

      it('takes as many ids as a magnet has files at most', async () => {
        const ids = Array.from({ length: MAGNET_FILES_AT_MOST }, (_, n) => `made-up-${String(n)}`);

        for (const action of ACTIONS) {
          const response = await actOn(action, { ids }, APP_TOKEN);
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({ data: { count: 0 } });
        }
      });
    });
  });

  describe('the theme of the interface', () => {
    const themeOf = async (response: Response) =>
      ((await response.json()) as { data: { theme: string } }).data.theme;
    const choose = (theme: unknown) =>
      call('/settings', { method: 'PATCH', token: APP_TOKEN, body: JSON.stringify({ theme }) });
    const chooseFont = (font: unknown) =>
      call('/settings', { method: 'PATCH', token: APP_TOKEN, body: JSON.stringify({ font }) });

    it('is the default one until a person chooses another, and only one that exists', async () => {
      expect(await themeOf(await call('/settings', { token: APP_TOKEN }))).toBe(DEFAULT_THEME);

      for (const refused of ['neon', '', 3, null]) {
        expect((await choose(refused)).status, String(refused)).toBe(400);
      }
      expect(await themeOf(await choose('ice'))).toBe('ice');
      expect(await themeOf(await call('/settings', { token: APP_TOKEN }))).toBe('ice');
    });

    it('has letters a person chooses too, among those that exist, whatever the theme (#723)', async () => {
      const settings = async () =>
        (
          (await (await call('/settings', { token: APP_TOKEN })).json()) as {
            data: { theme: string; font: string };
          }
        ).data;
      expect((await settings()).font).toBe(DEFAULT_FONT);

      for (const refused of ['comic-sans', '', 3, null]) {
        expect((await chooseFont(refused)).status, String(refused)).toBe(400);
      }
      expect((await chooseFont('system')).status).toBe(200);
      expect(await settings()).toMatchObject({ theme: DEFAULT_THEME, font: 'system' });
    });

    it('is on the page the engine serves, before any script runs', async () => {
      const staticDir = join(folder.path, 'renderer');
      await mkdir(staticDir);
      await writeFile(
        join(staticDir, 'index.html'),
        '<!doctype html>\n<html lang="en">\n  <head></head>\n</html>\n',
      );
      const serving = createApp({
        manager,
        integrations: await Integrations.open({
          vault: new MemoryVault(),
          alldebrid: new AllDebrid({ api: 'http://127.0.0.1:9', userAgent: 'Scia/spec' }),
          logger: silentLogger,
        }),
        apiToken: APP_TOKEN,
        extensionCode: EXTENSION_CODE,
        sessions: SESSIONS,
        version: '1.2.3',
        port: () => DEFAULT_API_PORT,
        staticDir,
        logger: silentLogger,
      });
      const page = async (path: string) => (await serving.request(`${ORIGIN}${path}`)).text();

      expect(await page('/')).toContain(
        `<html lang="en" data-theme="${DEFAULT_THEME}" data-font="${DEFAULT_FONT}">`,
      );

      await choose('wood-floor');
      await chooseFont('inter');

      expect(await page('/')).toContain(
        '<html lang="en" data-theme="wood-floor" data-font="inter">',
      );
      // Every address that is not a file is the page.
      expect(await page('/anything')).toContain('data-theme="wood-floor"');
      // And so is the page asked for by its file's name.
      expect(await page('/index.html')).toContain('data-theme="wood-floor"');
    });
  });
});
