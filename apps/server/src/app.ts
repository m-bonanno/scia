import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import {
  type AccountMagnetActed,
  accountMagnetIdsSchema,
  addDownloadsSchema,
  addMagnetsSchema,
  API_PREFIX,
  ApiErrorCode,
  type ChosenFolder,
  connectIntegrationSchema,
  deleteLinksSchema,
  downloadFolderSchema,
  downloadLimitSchema,
  type DownloadList,
  type DownloadsRemoved,
  type StartedNow,
  EVENTS_KEEP_ALIVE_MS,
  type GroupFolder,
  type Health,
  isIntegrationId,
  offerLinksSchema,
  type Pairing,
  rowIdsSchema,
  type RowsActed,
  saveLinkSchema,
  settingsPatchSchema,
  SNAPSHOT_EVENT,
  startBundleSchema,
  TORRENT_MOST_BYTES,
  isSiteId,
  nonceSchema,
  sealedSessionSchema,
  takeDownloadSchema,
} from '@scia/contracts';
import { extensionTokenOf } from '@scia/contracts/pairing';
import type { WornTheme } from '@scia/contracts/theme';
import { isServiceFailure, ServiceFailure, UnlockFailure } from '@scia/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { type DownloadManager, ManagerError, ManagerRefusal } from './download-manager.ts';
import { CodeConflictError, type Integrations, KeyNotKeptError } from './integrations.ts';
import { describeFailure, type Logger } from './logger.ts';
import { ServiceError } from './service-error.ts';
import { SESSION_MOST_CHARS, SessionError, type SiteSessions } from './site-sessions.ts';

// How often a page hears of a running download: four times a second reads as continuous.
const SNAPSHOT_INTERVAL_MS = 250;

// The page names its theme and its font from the first paint: its colours and its letters wait for
// no script, and for no answer of the engine.
function wearing(page: string, { theme, font }: WornTheme): string {
  return page.replace(/<html([^>]*)>/, `<html$1 data-theme="${theme}" data-font="${font}">`);
}

export interface AppDeps {
  readonly manager: DownloadManager;
  readonly integrations: Integrations;
  readonly sessions: SiteSessions;
  // The desktop app's own token: every route.
  readonly apiToken: string;
  // The code that pairs the browser extension. The token made from it opens EXTENSION_ROUTES and
  // nothing else (docs/adr/0002); the code itself opens nothing (docs/adr/0034).
  readonly extensionCode: string;
  readonly version: string;
  // The port the engine listens on, known only once it does.
  readonly port: () => number;
  readonly staticDir: string | undefined;
  readonly logger: Logger;
  // How long GET /events stays silent before it says it is still there; the contract's, but
  // for a spec.
  readonly eventsKeepAliveMs?: number;
}

// A comment of the event stream: no reader takes it for an event.
const STILL_HERE = ': idle\n\n';

const Caller = { App: 'app', Extension: 'extension' } as const;
type Caller = (typeof Caller)[keyof typeof Caller];

// Everything the browser extension's token opens: adding downloads and magnets, asking whether the
// token is still the one, and handing over the session of a site, with which sites have one. It
// reads nothing and changes nothing else.
const EXTENSION_ROUTES: ReadonlySet<string> = new Set([
  `POST ${API_PREFIX}/downloads`,
  `POST ${API_PREFIX}/downloads/take`,
  `POST ${API_PREFIX}/magnets`,
  `GET ${API_PREFIX}/extension/check`,
  `GET ${API_PREFIX}/extension/theme`,
  `GET ${API_PREFIX}/extension/sessions`,
  `PUT ${API_PREFIX}/extension/sessions`,
]);

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// A session sealed is written two characters a byte, and a character may take four of them.
const SEALED_MOST_BYTES = SESSION_MOST_CHARS * 8 + 1024;

const SESSION_STATUS: Partial<Record<ApiErrorCode, number>> = {
  [ApiErrorCode.InvalidRequest]: 400,
  [ApiErrorCode.NotFound]: 404,
  [ApiErrorCode.Conflict]: 409,
};

function sameToken(given: string, expected: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

function fail(status: number, code: ApiErrorCode, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

// What the service has against the account's magnets, or a link to save on it, said of those alone:
// about a key, the same word of the service is no answer, and stays SERVICE_UNAVAILABLE.
class AccountRefusedError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, cause: ServiceError) {
    super(cause.message, { cause });
    this.code = code;
  }
}
const SAID_OF_THE_ACCOUNT: ReadonlySet<string> = new Set([
  ApiErrorCode.NotPremium,
  ApiErrorCode.LinkRefused,
]);

async function ofTheAccount<T>(ask: () => Promise<T>): Promise<T> {
  return ask().catch((error: unknown) => {
    if (error instanceof ServiceError && SAID_OF_THE_ACCOUNT.has(error.failure)) {
      throw new AccountRefusedError(error.failure as ApiErrorCode, error);
    }
    throw error;
  });
}

export function createApp(deps: AppDeps): Hono {
  const { manager, integrations, sessions } = deps;
  const app = new Hono();

  // A page of any site can make the browser call 127.0.0.1 under a host name of its own (DNS
  // rebinding): only the engine's real address is answered.
  app.use('*', async (c, next) => {
    const host = new URL(c.req.url).host;
    const port = String(deps.port());
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      return fail(403, ApiErrorCode.Forbidden, 'Unknown host.');
    }
    await next();
    return undefined;
  });

  app.get(`${API_PREFIX}/health`, (c) => {
    const health: Health = { name: 'scia', version: deps.version };
    return c.json({ data: health });
  });

  const extensionToken = extensionTokenOf(deps.extensionCode);
  app.use(`${API_PREFIX}/*`, async (c, next) => {
    const token = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    if (token === undefined) {
      return fail(401, ApiErrorCode.Unauthorized, 'A token is required.');
    }
    const caller = sameToken(token, deps.apiToken)
      ? Caller.App
      : sameToken(token, await extensionToken)
        ? Caller.Extension
        : undefined;
    if (caller === undefined) {
      return fail(401, ApiErrorCode.Unauthorized, 'Unknown token.');
    }
    const route = `${c.req.method} ${c.req.path}`;
    if (caller === Caller.Extension && !EXTENSION_ROUTES.has(route)) {
      return fail(403, ApiErrorCode.Forbidden, 'This is not for the extension.');
    }
    await next();
    return undefined;
  });

  app.get(`${API_PREFIX}/downloads`, (c) => {
    const { downloads, paused } = manager.snapshot();
    return c.json({ data: downloads, paused } satisfies DownloadList);
  });

  app.post(`${API_PREFIX}/downloads`, async (c) => {
    const parsed = addDownloadsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more http(s) addresses.');
    }
    return c.json({ data: manager.add(parsed.data) }, 201);
  });

  app.post(`${API_PREFIX}/downloads/take`, async (c) => {
    const parsed = takeDownloadSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give an http(s) address and a size.');
    }
    if (!(await manager.reaches(parsed.data))) {
      return fail(409, ApiErrorCode.Conflict, 'The host does not give Scia this file.');
    }
    const { url, referrer, fileName } = parsed.data;
    return c.json({ data: manager.add({ urls: [url], referrer, fileName }) }, 201);
  });

  // A folder for what is added next, named by main, which showed the person the system's dialog
  // (#757): answered with an id, which is all the page sends.
  app.post(`${API_PREFIX}/folders`, async (c) => {
    const parsed = downloadFolderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Name the folder.');
    const id = await manager.chooseFolder(parsed.data.directory);
    return c.json({ data: { id } satisfies ChosenFolder }, 201);
  });

  // The links main read on the clipboard (docs/adr/0012): the app's token only, as every route
  // the extension's does not name.
  app.post(`${API_PREFIX}/downloads/offered`, async (c) => {
    const parsed = offerLinksSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more http(s) addresses.');
    }
    return c.json({ data: await manager.offer(parsed.data.urls) });
  });

  app.post(`${API_PREFIX}/downloads/start-ready`, (c) => c.json({ data: manager.startReady() }));

  // Every download at once, and what is added until they are resumed (#648).
  app.post(`${API_PREFIX}/downloads/pause-all`, async (c) =>
    c.json({ data: { count: await manager.pauseAll() } satisfies RowsActed }),
  );
  app.post(`${API_PREFIX}/downloads/resume-all`, (c) =>
    c.json({ data: { count: manager.resumeAll() } satisfies RowsActed }),
  );

  // The finished downloads the person counted off the list, their files kept (#215, #329); a
  // group's files only once all of them are finished (#214).
  app.post(`${API_PREFIX}/downloads/clear-completed`, async (c) => {
    const parsed = rowIdsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more download ids.');
    }
    manager.clearCompleted(parsed.data.ids);
    return c.body(null, 204);
  });

  // A list of rows of one kind acted on in one request, one change, by the same body and the same
  // refusal: downloads (#214), and magnets and links waiting for a choice (#440); the selection
  // sends them (#411).
  type ActOnList = (ids: readonly string[]) => Promise<RowsActed | DownloadsRemoved | StartedNow>;
  const actsOnList = (kind: string, rows: string, acts: Readonly<Record<string, ActOnList>>) => {
    for (const [action, act] of Object.entries(acts)) {
      app.post(`${API_PREFIX}/${kind}/${action}`, async (c) => {
        const parsed = rowIdsSchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) {
          return fail(400, ApiErrorCode.InvalidRequest, `Give one or more ${rows} ids.`);
        }
        return c.json({ data: await act(parsed.data.ids) });
      });
    }
  };
  actsOnList('downloads', 'download', {
    start: (ids) => Promise.resolve({ count: manager.startMany(ids) }),
    // Started at once, the downloads started last sent back to make room (#492).
    'start-now': (ids) => manager.startNowMany(ids),
    pause: async (ids) => ({ count: await manager.pauseMany(ids) }),
    resume: (ids) => Promise.resolve({ count: manager.resumeMany(ids) }),
    retry: (ids) => Promise.resolve({ count: manager.retryMany(ids) }),
    remove: (ids) => manager.removeMany(ids),
  });

  // The finished files and group folders a trash request sends to the system's trash, main's
  // alone (#491): the engine says where they are and removes the rows once main reports them gone.
  app.post(`${API_PREFIX}/downloads/trash`, async (c) => {
    const parsed = rowIdsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more download ids.');
    }
    return c.json({ data: await manager.trashPlan(parsed.data.ids) });
  });

  // Main opens a group's folder by its id: the page never names a path (#214).
  app.get(`${API_PREFIX}/groups/:id/folder`, (c) => {
    const folder: GroupFolder = { directory: manager.groupFolder(c.req.param('id')) };
    return c.json({ data: folder });
  });

  // Magnets pasted into the page, or right-clicked in the browser, for the connected service to fetch (#137; docs/adr/0014).
  app.post(`${API_PREFIX}/magnets`, async (c) => {
    const parsed = addMagnetsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more magnets.');
    return c.json({ data: manager.addMagnets(parsed.data.magnets, parsed.data.folder) }, 201);
  });

  // A .torrent file, its bytes the body, for the connected service to fetch (#597): one a request,
  // so that one refused stops none of the others. Its name is not asked: no address holds it.
  app.post(
    `${API_PREFIX}/magnets/torrents`,
    bodyLimit({
      maxSize: TORRENT_MOST_BYTES,
      onError: () => fail(413, ApiErrorCode.TorrentTooLarge, 'The file is too large.'),
    }),
    async (c) => {
      const { magnet, added } = await manager.addTorrent(new Uint8Array(await c.req.arrayBuffer()));
      return c.json({ data: magnet }, added ? 201 : 200);
    },
  );

  // The magnets of the connected service's account, for the page that shows them (#138, #592).
  app.get(`${API_PREFIX}/magnets/account`, async (c) =>
    c.json({ data: await ofTheAccount(() => manager.accountMagnets()) }),
  );

  // Magnets of the account taken into the list (#138), taken off the account or started again there
  // (#594): each named one's answer.
  const ofAccountMagnets: Readonly<
    Record<string, (ids: readonly number[]) => Promise<AccountMagnetActed[]>>
  > = {
    delete: (ids) => manager.deleteAccountMagnets(ids),
    restart: (ids) => manager.restartAccountMagnets(ids),
    take: (ids) => manager.takeAccountMagnets(ids),
  };
  for (const [change, act] of Object.entries(ofAccountMagnets)) {
    app.post(`${API_PREFIX}/magnets/account/${change}`, async (c) => {
      const parsed = accountMagnetIdsSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return fail(
          400,
          ApiErrorCode.InvalidRequest,
          'Magnets of the account are named by their numbers.',
        );
      }
      return c.json({ data: await ofTheAccount(() => act(parsed.data.ids)) });
    });
  }

  // The magnets main read on the clipboard (#139; docs/adr/0017): the app's token only.
  app.post(`${API_PREFIX}/magnets/offered`, async (c) => {
    const parsed = addMagnetsSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more magnets.');
    return c.json({ data: manager.offerMagnets(parsed.data.magnets) });
  });

  actsOnList('magnets', 'magnet', {
    retry: (ids) => Promise.resolve({ count: manager.retryMagnets(ids) }),
    remove: (ids) => Promise.resolve({ count: manager.removeMagnets(ids) }),
  });

  app.post(`${API_PREFIX}/magnets/:id/retry`, (c) =>
    c.json({ data: manager.retryMagnet(c.req.param('id')) }),
  );

  app.delete(`${API_PREFIX}/magnets/:id`, (c) => {
    manager.removeMagnet(c.req.param('id'));
    return c.body(null, 204);
  });

  actsOnList('bundles', 'link', {
    retry: (ids) => Promise.resolve({ count: manager.retryBundles(ids) }),
    remove: (ids) => Promise.resolve({ count: manager.removeBundles(ids) }),
  });

  // A link that opens into several files (#181; docs/adr/0025): the files the person chose, by
  // their place in its list, become downloads.
  app.post(`${API_PREFIX}/bundles/:id/start`, async (c) => {
    const parsed = startBundleSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Choose one or more of its files.');
    }
    return c.json({ data: manager.startBundle(c.req.param('id'), parsed.data.files) }, 201);
  });

  app.post(`${API_PREFIX}/bundles/:id/retry`, (c) =>
    c.json({ data: manager.retryBundle(c.req.param('id')) }),
  );

  app.delete(`${API_PREFIX}/bundles/:id`, (c) => {
    manager.removeBundle(c.req.param('id'));
    return c.body(null, 204);
  });

  app.get(`${API_PREFIX}/downloads/:id`, (c) => c.json({ data: manager.find(c.req.param('id')) }));

  app.post(`${API_PREFIX}/downloads/:id/start`, (c) =>
    c.json({ data: manager.start(c.req.param('id')) }),
  );

  app.put(`${API_PREFIX}/downloads/:id/directory`, async (c) => {
    const parsed = downloadFolderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Name the folder.');
    }
    return c.json({ data: await manager.setDirectory(c.req.param('id'), parsed.data.directory) });
  });

  app.put(`${API_PREFIX}/downloads/:id/speed-limit`, async (c) => {
    const parsed = downloadLimitSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Name a limit in bytes per second, or none.');
    }
    const { speedLimitBytesPerSecond } = parsed.data;
    return c.json({ data: manager.limitSpeed(c.req.param('id'), speedLimitBytesPerSecond) });
  });

  app.post(`${API_PREFIX}/downloads/:id/start-now`, async (c) =>
    c.json({ data: await manager.startNow(c.req.param('id')) }),
  );

  app.post(`${API_PREFIX}/downloads/:id/pause`, async (c) =>
    c.json({ data: await manager.pause(c.req.param('id')) }),
  );

  app.post(`${API_PREFIX}/downloads/:id/resume`, (c) =>
    c.json({ data: manager.resume(c.req.param('id')) }),
  );

  app.delete(`${API_PREFIX}/downloads/:id`, async (c) => {
    await manager.remove(c.req.param('id'));
    return c.body(null, 204);
  });

  app.get(`${API_PREFIX}/events`, (c) =>
    streamSSE(c, async (stream) => {
      // Ends the wait for a change when whoever listens has gone: a stream that closed leaves
      // no waiter behind in the manager.
      const gone = new AbortController();
      stream.onAbort(() => {
        gone.abort();
      });
      // The stream is never silent for long (EVENTS_KEEP_ALIVE_MS): a comment says the engine
      // is there, with nothing to send or between two lists.
      const stillHere = setInterval(() => {
        void stream.write(STILL_HERE);
      }, deps.eventsKeepAliveMs ?? EVENTS_KEEP_ALIVE_MS);
      try {
        let version = -1;
        while (!stream.aborted && !stream.closed) {
          version = await manager.nextChange(version, gone.signal);
          if (gone.signal.aborted) return;
          await stream.writeSSE({
            event: SNAPSHOT_EVENT,
            data: JSON.stringify(manager.snapshot()),
          });
          await stream.sleep(SNAPSHOT_INTERVAL_MS);
        }
      } finally {
        clearInterval(stillHere);
        gone.abort();
      }
    }),
  );

  app.get(`${API_PREFIX}/settings`, (c) => c.json({ data: manager.settings() }));

  app.patch(`${API_PREFIX}/settings`, async (c) => {
    const parsed = settingsPatchSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Not a setting, or out of its range.');
    }
    return c.json({ data: manager.updateSettings(parsed.data) });
  });

  // The folder is named by main, which showed the person the system's dialog: never among
  // the settings the page patches.
  app.put(`${API_PREFIX}/settings/download-directory`, async (c) => {
    const parsed = downloadFolderSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Name the folder.');
    }
    return c.json({ data: await manager.setDownloadDirectory(parsed.data.directory) });
  });

  app.get(`${API_PREFIX}/integrations`, async (c) => c.json({ data: await integrations.list() }));

  // What the account has left, for its page (docs/adr/0032).
  app.get(`${API_PREFIX}/integrations/:id/left`, async (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    return c.json({ data: await integrations.left(id) });
  });

  // The links saved on the account (#595). A link travels in the body, never in the address, which
  // is what a failed request leaves in the log.
  app.get(`${API_PREFIX}/integrations/:id/links`, async (c) => {
    if (!isIntegrationId(c.req.param('id'))) {
      return fail(404, ApiErrorCode.NotFound, 'No such service.');
    }
    return c.json({ data: await ofTheAccount(() => integrations.savedLinks()) });
  });

  app.post(`${API_PREFIX}/integrations/:id/links`, async (c) => {
    if (!isIntegrationId(c.req.param('id'))) {
      return fail(404, ApiErrorCode.NotFound, 'No such service.');
    }
    const parsed = saveLinkSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give a link.');
    await ofTheAccount(() => integrations.saveLink(parsed.data.link));
    return c.body(null, 204);
  });

  app.post(`${API_PREFIX}/integrations/:id/links/delete`, async (c) => {
    if (!isIntegrationId(c.req.param('id'))) {
      return fail(404, ApiErrorCode.NotFound, 'No such service.');
    }
    const parsed = deleteLinksSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give one or more links.');
    await ofTheAccount(() => integrations.deleteSavedLinks(parsed.data.links));
    return c.body(null, 204);
  });

  // The key comes in and never goes back out: no route answers it.
  app.put(`${API_PREFIX}/integrations/:id`, async (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    const parsed = connectIntegrationSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return fail(400, ApiErrorCode.InvalidRequest, 'Give the key of the service.');
    }
    return c.json({ data: await integrations.connect(id, parsed.data.apiKey) });
  });

  app.delete(`${API_PREFIX}/integrations/:id`, async (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    await integrations.disconnect(id);
    return c.body(null, 204);
  });

  // A code to confirm on the service's site (#136): what the service gives the key for stays in
  // the engine, and the key it gives is connected as a pasted one is.
  app.post(`${API_PREFIX}/integrations/:id/code`, async (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    return c.json({ data: await integrations.startCode(id) }, 201);
  });

  app.get(`${API_PREFIX}/integrations/:id/code`, (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    const code = integrations.code(id);
    if (code === undefined) return fail(404, ApiErrorCode.NotFound, 'No code was given.');
    return c.json({ data: code });
  });

  app.delete(`${API_PREFIX}/integrations/:id/code`, (c) => {
    const id = c.req.param('id');
    if (!isIntegrationId(id)) return fail(404, ApiErrorCode.NotFound, 'No such service.');
    // A code may be named: only that one is forgotten.
    integrations.cancelCode(id, c.req.query('code'));
    return c.body(null, 204);
  });

  app.get(`${API_PREFIX}/extension/pairing`, (c) => {
    const pairing: Pairing = { token: deps.extensionCode, port: deps.port() };
    return c.json({ data: pairing });
  });

  app.get(`${API_PREFIX}/extension/check`, (c) => c.body(null, 204));

  app.get(`${API_PREFIX}/extension/theme`, (c) => {
    const { theme, font } = manager.settings();
    return c.json({ data: { theme, font } satisfies WornTheme });
  });

  // The sessions of the sites (docs/adr/0034): the extension hands them over, sealed, and the app
  // forgets them. No answer holds a cookie.
  app.get(`${API_PREFIX}/extension/sessions`, async (c) => {
    const nonce = nonceSchema.safeParse(c.req.query('nonce'));
    if (!nonce.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give a nonce.');
    return c.json({ data: await sessions.offer(nonce.data) });
  });

  app.put(
    `${API_PREFIX}/extension/sessions`,
    bodyLimit({
      maxSize: SEALED_MOST_BYTES,
      onError: () => fail(413, ApiErrorCode.InvalidRequest, 'The session is too large.'),
    }),
    async (c) => {
      const parsed = sealedSessionSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return fail(400, ApiErrorCode.InvalidRequest, 'Give a sealed session.');
      await sessions.take(parsed.data);
      return c.body(null, 204);
    },
  );

  app.get(`${API_PREFIX}/sessions`, (c) => c.json({ data: sessions.kept() }));

  app.delete(`${API_PREFIX}/sessions/:site`, async (c) => {
    const site = c.req.param('site');
    if (!isSiteId(site)) return fail(404, ApiErrorCode.NotFound, 'No such site.');
    await sessions.forget(site);
    return c.body(null, 204);
  });

  app.all(`${API_PREFIX}/*`, () => fail(404, ApiErrorCode.NotFound, 'No such route.'));

  // The renderer: its files by name, its page for every other address.
  app.get('*', async (c) => {
    const { staticDir } = deps;
    if (staticDir === undefined) return c.notFound();
    const requested = join(staticDir, normalize(decodeURIComponent(c.req.path)));
    const isAsset = requested.startsWith(`${staticDir}${sep}`) && extname(requested) !== '';
    const page = join(staticDir, 'index.html');
    const file = isAsset ? requested : page;
    try {
      // The page is the one file served wearing something, also when it is asked for by name.
      const body =
        file === page
          ? wearing(await readFile(file, 'utf8'), manager.settings())
          : new Uint8Array(await readFile(file));
      return c.body(body, 200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
      });
    } catch {
      return c.notFound();
    }
  });

  app.onError((error, c) => {
    if (error instanceof ManagerError) {
      if (error.refusal === ManagerRefusal.NotFound) {
        return fail(404, ApiErrorCode.NotFound, error.message);
      }
      if (error.refusal === ManagerRefusal.NotATorrent) {
        return fail(422, ApiErrorCode.NotATorrent, error.message);
      }
      return error.refusal === ManagerRefusal.Invalid
        ? fail(400, ApiErrorCode.InvalidRequest, error.message)
        : fail(409, ApiErrorCode.Conflict, error.message);
    }
    if (error instanceof ServiceError) {
      if (error.failure === UnlockFailure.NeedsService) {
        return fail(409, ApiErrorCode.ServiceNeeded, error.message);
      }
      // The service was asked and said no (422), or could not be asked (502).
      // A refusal that is about a link has no place here: only a key is given on this API.
      const failure = isServiceFailure(error.failure) ? error.failure : ServiceFailure.Unavailable;
      const status = failure === ServiceFailure.Unavailable ? 502 : 422;
      return fail(status, failure, error.message);
    }
    if (error instanceof AccountRefusedError) {
      return fail(422, error.code, error.message);
    }
    if (error instanceof CodeConflictError) {
      return fail(409, ApiErrorCode.Conflict, error.message);
    }
    if (error instanceof SessionError) {
      return fail(SESSION_STATUS[error.code] ?? 500, error.code, error.message);
    }
    if (error instanceof KeyNotKeptError) {
      return fail(500, ApiErrorCode.KeyNotKept, error.message);
    }
    deps.logger.error('request_failed', { path: c.req.path, error: describeFailure(error) });
    return fail(500, ApiErrorCode.InternalError, 'The engine failed on this request.');
  });

  return app;
}
