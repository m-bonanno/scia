import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { AllDebrid } from './alldebrid.ts';
import { createApp } from './app.ts';
import { Bunkr } from './bunkr.ts';
import { InstagramStories } from './instagram-stories.ts';
import { LinkedInPosts } from './linkedin-posts.ts';
import { parseConfig, type ServerConfig } from './config.ts';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { Integrations } from './integrations.ts';
import { MemoryVault, ParentVault } from './key-vault.ts';
import { exitCodeOf } from './listen-failure.ts';
import { createJsonLogger, describeFailure, type Logger } from './logger.ts';
import { signingKeyOf } from './openpgp.ts';
import type { PageReader } from './page-reader.ts';
import { parentPort } from './parent-port.ts';
import { SessionReader } from './session-reader.ts';
import { SiteSessions } from './site-sessions.ts';
import { JsonStateStore } from './state-store.ts';
import { TorrentFiles } from './torrent-files.ts';
import { trustTheComputer } from './trusted-certificates.ts';
import { runPrefixOf, YtDlp } from './yt-dlp.ts';
import { certificatesForYtDlp } from './yt-dlp-certificates.ts';
import { YtDlpReleases } from './yt-dlp-releases.ts';
import { YT_DLP_SIGNING_KEY } from './yt-dlp-signing-key.ts';
import { openYtDlpUpdates, type YtDlpUpdates } from './yt-dlp-updates.ts';

// The engine tells main where it listens; main tells it to stop before quitting.
export interface ReadyMessage {
  readonly type: 'ready';
  readonly port: number;
}
export interface ShutdownMessage {
  readonly type: 'shutdown';
}

async function extensionCodeIn(dataDir: string): Promise<string> {
  const path = join(dataDir, 'extension-token');
  try {
    const stored = (await readFile(path, 'utf8')).trim();
    if (/^[0-9a-f]{64}$/.test(stored)) return stored;
  } catch {
    // First start, or a file nobody can read: a new code, and the extension is paired again.
  }
  const code = randomBytes(32).toString('hex');
  await writeFile(path, code, { mode: 0o600 });
  return code;
}

// A read of a page that has not ended in this long is given up, however much yt-dlp said: it
// waits up to 30 s on a silent site itself (`--socket-timeout`), and may ask a site several times.
const PAGE_READ_LIMIT_MS = 90_000;

const programNameOf = ({ version }: Pick<ServerConfig, 'version'>) => `Scia/${version}`;

// What the hosts of files and pages are told Scia is.
const userAgentOf = (config: Pick<ServerConfig, 'version'>) =>
  `Mozilla/5.0 (compatible; ${programNameOf(config)})`;

// A yt-dlp that is named and missing reads no page: pages are fetched as they stand, as without
// one, rather than every page failing for a program that is not there. One that main says the
// release of is brought up to date (docs/adr/0011), and each read runs the build in use then.
export async function pageReaderOf(
  config: Pick<
    ServerConfig,
    'ytDlp' | 'ytDlpUpdates' | 'ytDlpReleases' | 'tempDir' | 'dataDir' | 'version'
  >,
  logger: Logger,
  sessions: SiteSessions,
  computerCertificates: readonly string[] = [],
): Promise<{ pageReader?: PageReader; updates?: YtDlpUpdates }> {
  const shipped = config.ytDlp;
  if (shipped === undefined) return {};
  if (!existsSync(shipped)) {
    logger.warn('page_reader_missing', {});
    return {};
  }
  const updates =
    config.ytDlpUpdates === undefined
      ? undefined
      : await openYtDlpUpdates({
          shipped: { path: shipped, version: config.ytDlpUpdates.version },
          asset: config.ytDlpUpdates.asset,
          folder: join(config.dataDir, 'yt-dlp'),
          releases: new YtDlpReleases({
            address: config.ytDlpReleases,
            userAgent: programNameOf(config),
          }),
          signingKey: signingKeyOf(YT_DLP_SIGNING_KEY),
          logger,
        });
  const reader = await YtDlp.open({
    command: () => updates?.command() ?? shipped,
    onNotStarted: (command) => updates?.setAside(command),
    timeoutMs: PAGE_READ_LIMIT_MS,
    tempDir: config.tempDir,
    runPrefix: runPrefixOf(config.dataDir),
    certificates: certificatesForYtDlp({ computer: computerCertificates, logger }),
    logger,
  });
  const userAgent = userAgentOf(config);
  const posts = new LinkedInPosts(reader, { userAgent });
  const stories = new InstagramStories(posts, { userAgent });
  const pageReader = new SessionReader(stories, sessions);
  return updates === undefined ? { pageReader } : { pageReader, updates };
}

export async function main(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<void> {
  const logger = createJsonLogger(console.log);
  const config = parseConfig(env);
  // Before anything that may ask a host: a connected service is asked as it is opened.
  const computerCertificates = trustTheComputer({ logger });
  await mkdir(config.dataDir, { recursive: true });

  // Main keeps the keys of the services, where the system protects them. Under plain Node
  // there is no main: a key lasts as long as this process, and is written nowhere.
  const keeper = parentPort();
  const vault = keeper === undefined ? new MemoryVault() : new ParentVault(keeper);
  const extensionCode = await extensionCodeIn(config.dataDir);
  const sessions = await SiteSessions.open({ vault, code: extensionCode, logger });
  const integrations = await Integrations.open({
    vault,
    alldebrid: new AllDebrid({ api: config.alldebridApi, userAgent: programNameOf(config) }),
    logger,
    hostsFile: join(config.dataDir, 'alldebrid-hosts.json'),
  });

  const { pageReader, updates } = await pageReaderOf(
    config,
    logger,
    sessions,
    computerCertificates,
  );
  const userAgent = userAgentOf(config);
  const source = new HttpSource(userAgent);
  const manager = await DownloadManager.open({
    source,
    programName: programNameOf(config),
    bunkr: new Bunkr({ userAgent, ...(config.bunkr === undefined ? {} : { site: config.bunkr }) }),
    store: new JsonStateStore(join(config.dataDir, 'state.json')),
    defaultDirectory: config.downloadDir,
    logger,
    resolver: integrations,
    magnets: integrations,
    services: integrations,
    torrents: new TorrentFiles(join(config.dataDir, 'torrents'), logger),
    ...(pageReader === undefined ? {} : { pageReader }),
  });

  let port = config.port;
  const app = createApp({
    manager,
    integrations,
    apiToken: config.apiToken,
    sessions,
    extensionCode,
    version: config.version,
    port: () => port,
    staticDir: config.staticDir,
    logger,
  });

  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: config.port }, (info) => {
    port = info.port;
    logger.info('listening', {
      port,
      version: config.version,
      node: process.versions.node,
      // Read by Node itself, once, as the process starts: it says it nowhere else (#267).
      diskThreads: Number(process.env.UV_THREADPOOL_SIZE ?? 4),
    });
    parentPort()?.postMessage({ type: 'ready', port } satisfies ReadyMessage);
    // Once the engine answers: nothing in its start waits on yt-dlp's releases.
    updates?.start(manager);
  });
  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.error('listen_failed', { port: config.port, error: describeFailure(error) });
    process.exit(exitCodeOf(error));
  });

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    const asked = performance.now();
    logger.info('stopping');
    void Promise.all([manager.close(), updates?.close()])
      .catch((error: unknown) => {
        logger.error('shutdown_failed', { error: describeFailure(error) });
      })
      .finally(() => {
        source.close();
        server.close();
        logger.info('stopped', { ms: Math.round(performance.now() - asked) });
        process.exit(0);
      });
  };
  parentPort()?.on('message', (event) => {
    if ((event.data as Partial<ShutdownMessage> | null)?.type === 'shutdown') shutdown();
  });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
