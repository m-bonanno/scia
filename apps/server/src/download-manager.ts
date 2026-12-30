import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  type AccountMagnet,
  type AccountMagnetActed,
  AccountMagnetRefusal,
  type Bundle,
  type CodeConnectFailed,
  type Download,
  IntegrationId,
  type Magnet,
  type PageFolder,
  type Settings,
  type SettingsPatch,
  type Snapshot,
  type StartedNow,
  type TakeDownload,
  type TrashPlan,
} from '@scia/contracts';
import {
  AlbumFailure,
  BundleFailure,
  BundleStatus,
  canPause,
  canResume,
  canStart,
  DownloadFailure,
  DownloadStatus,
  DownloadWork,
  FALLBACK_FILE_NAME,
  FileKind,
  fileKindOfName,
  fileNameFromHost,
  fileNameFromUrl,
  type GrowthRule,
  hashOfMagnet,
  HEAD_BYTES,
  isPageInPlace,
  isServiceFailure,
  isUnderMagnetFolder,
  knownNamesOf,
  magnetFolders,
  MagnetStage,
  MagnetStatus,
  nextToStart,
  oneAtATime,
  queueOrder,
  type NamesOfFile,
  sendBackFor,
  PageFailure,
  whenFree,
  withExtensionOf,
  sanitizeFileName,
  sanitizeFolderName,
  titleOfVideo,
  type Segment,
  SMOOTHING_MS,
  estimateLeft,
  SpeedMeter,
  isNameTaken,
  isUnderWay,
  isUnfinished,
  uniqueFileName,
  uniqueFolderName,
  UnlockFailure,
  WaitCause,
} from '@scia/core';
import { BundleKind, bundleKindOf, bundleName } from './bundle-links.ts';
import type { Bunkr } from './bunkr.ts';
import { isMaintenance } from './bunkr-pages.ts';
import type { VisitorCookie } from './cookies.ts';
import { defaultRetryDelayMs, DownloadTask, MAX_ATTEMPTS } from './download-task.ts';
import { HlsTask, piecesOf, type Timeline } from './hls-task.ts';
import { driveAddressOf, driveRefusalOf } from './google-drive.ts';
import { storyOf } from './instagram-stories.ts';
import type { LinkResolver, UnlockedLink } from './link-resolver.ts';
import { linkedInPostOf } from './linkedin-posts.ts';
import { describeFailure, type Logger } from './logger.ts';
import type { MagnetFile, MagnetService } from './magnet-service.ts';
import { MagnetWatch, nameOfMagnet, torrentNamedBy } from './magnet-watch.ts';
import { makeFolder } from './make-folder.ts';
import {
  type ChosenMedia,
  chooseMedia,
  type Join,
  joinedInto,
  JOINS,
  type MediaKind,
  type MediaSource,
  PageError,
  type PageFormat,
  type StreamQueries,
} from './media-choice.ts';
import { joinIntoMp4 } from './mp4-join.ts';
import { joinIntoWebm } from './webm-join.ts';
import { PairTask, pictureOf, soundOf } from './pair-task.ts';
import { isPageOfVideoAlone, Offered, offeredAs } from './offered-links.ts';
import { type MarkDownloaded, markerFor } from './origin-mark.ts';
import { type MarkSparse, sparseMarkerFor } from './sparse-file.ts';
import { isPagePost, type PageMedia, type PagePost, type PageReader } from './page-reader.ts';
import { redditImageOf } from './reddit.ts';
import {
  DiskError,
  FileReplaced,
  headOf,
  isBusy,
  isUnanswered,
  RemoteError,
  type RemoteFile,
  type RemoteSource,
  type RequestHeaders,
  retryWaitMs,
} from './remote-source.ts';
import { ServiceError } from './service-error.ts';
import {
  type BundleFile,
  type BundleRecord,
  DEFAULT_SETTINGS,
  type DownloadRecord,
  type GroupRecord,
  type MagnetRecord,
  type StateStore,
} from './state-store.ts';
import { type Allowance, Throttle, underBoth } from './throttle.ts';
import { readTorrent } from './torrent-file.ts';
import type { TorrentFiles } from './torrent-files.ts';
import { asksForAnother, Waits } from './waits.ts';

export const PART_SUFFIX = '.scia';
// What a download keeps beside its name while it runs: its part file, a stream's pieces, and a
// pair's picture and sound.
const WORKING_SUFFIXES = [
  PART_SUFFIX,
  piecesOf(PART_SUFFIX),
  pictureOf(PART_SUFFIX),
  soundOf(PART_SUFFIX),
] as const;

const CHECKPOINT_MS = 5000;
// How long a host has to show a file the browser is already downloading: the browser gives the
// extension fifteen seconds before it goes on by itself.
const REACH_LIMIT_MS = 5000;
// The name of a page's video whose site does not say what it is called.
const UNTITLED = 'video';
// How long a link copied to the clipboard waits for the service to say whether it is a file
// host's. One it has not said of by then is not taken: no link is offered on a guess.
const OFFER_HOST_LIMIT_MS = 5000;
// The host of the link that was added: a site's, whatever server of its sends the file.
const hostOf = ({ url }: DownloadRecord) => new URL(url).host;

// Whom a download may wait for: its host, and its service until that gave a link.
const hostKey = (record: DownloadRecord) => `host:${hostOf(record)}`;
const serviceKey = (service: IntegrationId) => `service:${service}`;
const whomItNeeds = (record: DownloadRecord) => [
  ...(record.via === null || record.unlockedUrl !== null ? [] : [serviceKey(record.via)]),
  hostKey(record),
];

// What the host of a direct link a service gave answers once the link has expired (#180).
// AllDebrid's documentation does not say how long a link lasts, nor how it answers after, and
// names no code of its own for it.
const EXPIRED = new Set([403, 410]);

// What a site answers a program where it shows a browser the page: a refusal, too many requests, a
// redirect without end or to an address nobody can follow. Its page is asked of the page's reader
// (docs/adr/0009, #869).
const TURNED_AWAY = new Set([301, 302, 303, 307, 308, 403, 412, 429]);
const isTurnedAway = (error: unknown): error is RemoteError =>
  error instanceof RemoteError && error.status !== null && TURNED_AWAY.has(error.status);

// The pages whose readers are Scia's own: asked of a site that has just refused, they would take it
// another name, or the session of the person.
const isReadByScia = (url: string) =>
  storyOf(url) !== undefined || linkedInPostOf(url) !== undefined;

// Something else where the file of a service's direct link was (docs/adr/0022). Its failure is the
// one of a host that refuses the link, with no status: the row says the link the service gave
// no longer works, and that "Retry" asks for a new one.
class NotTheFile extends RemoteError {
  constructor() {
    super(DownloadFailure.HttpStatus, false, 'The link the service gave did not answer the file.');
  }
}

// The same of a link no service gave, whose row says to open it in the browser (docs/adr/0009, #851).
class PageInPlace extends RemoteError {
  constructor() {
    super(DownloadFailure.WebPage, false, 'The link answered a web page in the place of a file.');
  }
}

export const ManagerRefusal = {
  NotFound: 'NOT_FOUND',
  Conflict: 'CONFLICT',
  Invalid: 'INVALID_REQUEST',
  NotATorrent: 'NOT_A_TORRENT',
} as const;
export type ManagerRefusal = (typeof ManagerRefusal)[keyof typeof ManagerRefusal];

export class ManagerError extends Error {
  override readonly name = 'ManagerError';
  readonly refusal: ManagerRefusal;

  constructor(refusal: ManagerRefusal, message: string) {
    super(message);
    this.refusal = refusal;
  }
}

export interface ManagerDeps {
  readonly source: RemoteSource;
  readonly store: StateStore;
  readonly defaultDirectory: string;
  readonly logger: Logger;
  // What turns a hoster's link into a direct one, through a connected service. Without it
  // every link is fetched as it stands.
  readonly resolver?: LinkResolver;
  // What fetches a pasted magnet, through a connected service (#137). Without it every magnet
  // says that it needs one.
  readonly magnets?: MagnetService;
  // Where the .torrent files of the list are kept (#597). Without it none is taken.
  readonly torrents?: TorrentFiles;
  readonly magnetPollMs?: number;
  // What finds the video a page plays, when a link is a page or its host turns Scia away. Without
  // it every page is fetched as it stands.
  readonly pageReader?: PageReader;
  // Scia's own name, bare: how a host that shows browsers a page is asked for its file (#867).
  // Without it none is asked again.
  readonly programName?: string;
  // What reads Bunkr's albums and its files' pages (docs/adr/0024). Without it, their links are
  // fetched as they stand.
  readonly bunkr?: Bunkr;
  // What marks a finished file as coming from the network; the running system's by default.
  readonly markDownloaded?: MarkDownloaded;
  // What makes a new part file sparse; the running system's by default.
  readonly markSparse?: MarkSparse;
  readonly now?: () => number;
  readonly newId?: () => string;
  readonly checkpointMs?: number;
  readonly retryDelayMs?: (attempt: number) => number;
  // When a file's download adds connections (download-task.ts).
  readonly growthRule?: GrowthRule;
  // How long a host or a service that does not answer is left before it is asked again, by how many
  // times in a row it did not (waits.ts).
  readonly waitMs?: (round: number) => number;
  readonly hostIsThereMs?: number;
  // Which services are connected, said by every snapshot (#146). Without it, none is.
  readonly services?: ConnectedServices;
}

// The services Scia holds a key for, and a word whenever that changes: `Integrations` says it.
export interface ConnectedServices {
  readonly connected: () => readonly IntegrationId[];
  // The last confirmed code whose key connected nothing (#146).
  readonly codeConnectFailed: () => CodeConnectFailed | null;
  readonly onChange: (listener: () => void) => () => void;
}

// Why a running download is being stopped, which decides what it is afterwards.
const StopIntent = {
  Pause: 'pause',
  Remove: 'remove',
  Shutdown: 'shutdown',
  // Back to the queue's head, its bytes kept, to make room for a download started now (#492).
  SendBack: 'send-back',
} as const;
type StopIntent = (typeof StopIntent)[keyof typeof StopIntent];

interface Running {
  readonly controller: AbortController;
  readonly meter: SpeedMeter;
  readonly smoothed: SpeedMeter;
  // Its own speed limit, under the one for all.
  readonly throttle: Throttle;
  readonly startedAt: number;
  // The bytes it had when it started.
  startedWith: number;
  // When its last byte came: on `performance.now()`, as `startedAt`.
  heardAt: number | undefined;
  task: DownloadTask | HlsTask | PairTask | undefined;
  intent: StopIntent | undefined;
  settled: Promise<void>;
}

// A host that sent another download bytes for this long after this one began to fail is there: what
// fails is this one's file.
const HOST_IS_THERE_MS = 5000;
// As many times in a row that the trouble looks a download's own end its waiting: its host or its
// service was there during the run, for another or for bytes that could not be kept.
const MOST_OF_ITS_OWN = 3;

// A download that waited, and has got no further since.
interface Waited {
  readonly times: number;
  readonly ofItsOwn: number;
  readonly at: number;
}

// What was chosen of a page's video, as the record keeps it.
type VideoSource = NonNullable<NonNullable<DownloadRecord['video']>['source']>;

// What is kept of the format chosen: where it is, and how it is asked for.
function videoSourceOf(chosen: ChosenMedia): VideoSource {
  return {
    url: chosen.url,
    headers: { ...chosen.headers },
    cookies: [...(chosen.cookies ?? [])],
    kind: chosen.kind,
    requestBytes: chosen.requestBytes,
    streamQueries: chosen.streamQueries ?? null,
    videoSeconds: chosen.videoSeconds ?? null,
    formatId: chosen.formatId ?? null,
    sound:
      chosen.sound === undefined
        ? null
        : {
            url: chosen.sound.url,
            headers: { ...chosen.sound.headers },
            cookies: [...(chosen.sound.cookies ?? [])],
            requestBytes: chosen.sound.requestBytes,
            streamQueries: chosen.sound.streamQueries ?? null,
            formatId: chosen.sound.formatId ?? null,
          },
  };
}

// The name of an item of a post of several (#208): its place first, padded to the count's digits
// and two at least, so that rows cut at their end and a folder sorted by name keep the order (the
// product designer, #208), then what the post is called; the container's extension once known.
function itemFileName(
  post: string | undefined,
  place: number,
  count: number,
  ext?: string,
): string {
  const digits = Math.max(2, String(count).length);
  const title = post?.trim();
  const stem = `${String(place).padStart(digits, '0')} ${title === undefined || title === '' ? UNTITLED : title}`;
  return sanitizeFileName(ext === undefined ? stem : `${stem}.${ext}`);
}

// A post of several items read for a download that is none of them: its link is opened into its
// items (`#openPost`), as an album is, at the step of its run that read it.
class PostRead extends Error {
  override readonly name = 'PostRead';
  readonly post: PagePost;

  constructor(post: PagePost) {
    super('The page is a post of several items.');
    this.post = post;
  }
}

// Leaves the questions to a link's host once its page was read past the host's refusal (#869).
class VideoFound extends Error {}

// Where a download's bytes are, and how they are asked for.
interface Located {
  readonly url: string;
  readonly headers: RequestHeaders;
  // Of a page's video alone.
  readonly cookies?: readonly VisitorCookie[] | undefined;
  // What the host said of the file; nothing for a stream, whose playlist the task reads.
  readonly remote: RemoteFile | null;
  readonly kind: MediaKind;
  // The most bytes one request asks, as a page's reader names it; null for every other file.
  readonly requestBytes: number | null;
  // Of a stream alone. `soundApart` is its sound, when it is in a playlist of its own (#877).
  readonly streamQueries?: StreamQueries | null;
  readonly videoSeconds?: number | null;
  readonly formatId?: string | null;
  readonly soundApart?: MediaSource | null;
  // Of a pair (docs/adr/0021): where its sound is, and what its host said of it. The rest is the
  // picture's.
  readonly sound?: MediaSource & { readonly remote: RemoteFile };
}

// The page a link was on is said to the host of that link, never to the host a service sent
// Scia to instead. The video of a page is asked for with the headers its site gave, and the
// visitor's cookies its reader named, each sent to the addresses it is for.
function headersOf(record: DownloadRecord): RequestHeaders {
  return record.referrer === null || record.via !== null ? {} : { referer: record.referrer };
}

// A pair whose join was refused, all that was fetched of it gone: the same run goes on to another
// version of the page (the owner, #323).
class JoinRefused extends PageError {
  constructor(cause: PageError) {
    super(PageFailure.NotJoined, cause.message, { cause });
  }
}

// What the playlists of a picture and a sound apart may say, and no other version of the page be
// held to: another reading of the page may find it otherwise.
const UNFIT: ReadonlySet<PageFailure> = new Set([
  PageFailure.Drm,
  PageFailure.Live,
  PageFailure.VideoUnavailable,
  PageFailure.Unreadable,
]);

// What a page offers of one video, and the name its file takes in a container.
interface OfferedMedia {
  readonly formats: readonly PageFormat[];
  readonly nameOf: (ext: string) => string;
}

// The name a row's kind is read from: its file's, or, until that is known, what the service calls
// it (#805). What a site calls a video is a title, whatever it ends with.
function nameOfKind(record: DownloadRecord): string {
  const isOfPage = record.fromPage || offeredAs(record.url) === Offered.VideoPage;
  return record.title === null || record.named || isOfPage ? record.fileName : record.title;
}

// Until a file is named, a name with no kind in it is a guess, and its address may say more (#885).
function kindOf(record: DownloadRecord): FileKind {
  const kind = fileKindOfName(nameOfKind(record));
  const isUnknown = kind === FileKind.Other && !record.named;
  return isUnknown && isPageOfVideoAlone(record.url) ? FileKind.Video : kind;
}

const REFUSAL_OF = {
  mp4: 'joinRefused',
  webm: 'webmJoinRefused',
  stream: 'streamJoinRefused',
} as const;

// The container a named page's video already holds bytes of: what its stored video says, or —
// that refused at load — what its name ends with.
function containerOf(record: DownloadRecord): string {
  return record.video?.media.ext ?? record.fileName.slice(record.fileName.lastIndexOf('.') + 1);
}

// The joins that were not refused to it (#241, #239, #877).
const joinsOf = (record: DownloadRecord): Join[] =>
  JOINS.filter((join) => !record[REFUSAL_OF[join]]);

interface Progress {
  readonly downloadedBytes: number;
  readonly segments: Segment[];
  readonly timeline: Timeline | null;
  // Of a stream, the bytes of its whole pieces; of a file, its bytes.
  readonly wholeBytes?: number;
}

// A stream's task says nothing until it has read its playlist: the record says what was kept,
// so that the row does not drop to nothing on a resume.
function progressOf(task: DownloadTask | HlsTask | PairTask | undefined): Progress | undefined {
  if (task === undefined) return undefined;
  if (task instanceof HlsTask) {
    const progress = task.progress();
    return progress.timeline === null ? undefined : { ...progress, segments: [] };
  }
  return { ...task.progress(), timeline: null };
}

// What the state keeps of a task: what its newest sync found on the disk (#347). A stream's pieces
// are each synced before its timeline counts them.
function coveredOf(task: DownloadTask | HlsTask | PairTask): Progress | undefined {
  if (task instanceof HlsTask) {
    const covered = task.covered();
    return covered.timeline === null ? undefined : { ...covered, segments: [] };
  }
  return { ...task.covered(), timeline: null };
}

// What is left to fetch: of a file's size, or — for a stream, whose size is not known — what the
// pieces already fetched say of the rest, at the same bytes per second of video.
function bytesLeft(
  totalBytes: number | null,
  downloadedBytes: number,
  timeline: Timeline | null,
): number | null {
  if (totalBytes !== null) return totalBytes - downloadedBytes;
  if (timeline === null) return null;
  const doneMs = timeline.segments.reduce((sum, piece) => sum + piece.downloaded, 0);
  if (doneMs === 0) return null;
  return Math.round((downloadedBytes * (timeline.totalMs - doneMs)) / doneMs);
}

// One address however it was written: the case of its scheme and host, an empty path.
function addressOf(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

// Something that is not a folder stands at this path.
function isFileThere(path: string): boolean {
  try {
    return !statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// The host's file is not the one the record's bytes are of: another size, or another validator
// where both answers carry one.
function isAnotherFile(record: DownloadRecord, remote: RemoteFile): boolean {
  return (
    record.totalBytes !== remote.totalBytes ||
    (record.validator !== null &&
      remote.validator !== null &&
      record.validator !== remote.validator)
  );
}

// What the file of a link is called, by whoever says it. A name that came with the download is the
// only one that counts.
function namesOf(record: DownloadRecord, remote: RemoteFile): NamesOfFile {
  if (record.nameKept) return { given: [record.fileName], fromAddress: [] };
  const byHost = remote.fileName === undefined ? [] : [remote.fileName];
  const isByAddress = remote.isNamedByAddress === true;
  return {
    given: isByAddress ? [] : byHost,
    fromAddress: [
      record.fileName,
      // A service's link is opened by the service: its address names no file by itself.
      ...(record.via === null ? [fileNameFromUrl(record.url)] : []),
      ...(isByAddress ? byHost : []),
    ],
  };
}

// Why the service did not open a link into its files: what it says of the key, the network or
// the account as it says it of any link; a refusal of the link itself, of whatever kind, is that
// it does not open this one; anything else, that it could not be asked.
function bundleFailureOf(error: unknown): BundleFailure {
  if (!(error instanceof ServiceError)) return BundleFailure.Unavailable;
  if (isServiceFailure(error.failure)) return error.failure;
  if (error.failure === UnlockFailure.NotPremium) return BundleFailure.NotPremium;
  if (error.failure === UnlockFailure.NeedsService) return BundleFailure.NeedsService;
  return BundleFailure.Refused;
}

// A refusal from the address a site gave a file at this run (docs/adr/0024): the row says that
// address stopped working, not the link the person pasted, and that a retry asks for a new one.
// Only a refusal that cannot heal, a 4xx: a busy server (5xx, 429, 408, 425, a 204 — what
// `HttpSource` marks retryable) is no dead link, and keeps the sentence of a busy server, as does
// a host that ignored a range (a 200).
function ofTheSitesLink(error: unknown): unknown {
  if (
    !(error instanceof RemoteError) ||
    error.retryable ||
    error.status === null ||
    error.status < 400
  ) {
    return error;
  }
  return new RemoteError(
    AlbumFailure.LinkFailed,
    false,
    'The link the site gave no longer works.',
    {
      cause: error,
      status: error.status,
    },
  );
}

function partPathOf(record: DownloadRecord): string {
  return join(record.directory, `${record.fileName}${PART_SUFFIX}`);
}

// Whether a download's folder is the folder or inside it.
function isWithin(directory: string, folder: string): boolean {
  return directory === folder || directory.startsWith(folder + sep);
}

// The folders between a group's folder and the downloads' own: Scia made them for the files.
function subfoldersOf(folder: string, records: readonly DownloadRecord[]): string[] {
  const found = new Set<string>();
  for (const record of records) {
    for (
      let directory = record.directory;
      directory !== folder && isWithin(directory, folder);
      directory = dirname(directory)
    ) {
      found.add(directory);
    }
  }
  return [...found];
}

// The queue, the names, the state on disk. What a single download does on the network and the
// disk is DownloadTask's.
export class DownloadManager {
  readonly #deps: ManagerDeps;
  readonly #records: DownloadRecord[];
  // The magnets the service is fetching, or could not: theirs is the list's top (#137).
  #magnets: MagnetRecord[];
  readonly #magnetWatch: MagnetWatch;
  // The links that open into several files, until the person starts the ones they chose (#181).
  #bundles: BundleRecord[];
  // The groups of files a link opened into (#214), or a page's (#940), each while a file of it is in
  // the list.
  #groups: GroupRecord[];
  // Those the service is being asked about, each with what stops the question.
  readonly #opening = new Map<string, AbortController>();
  // The ready rows of videos' pages whose title is wanted (#285), in the order they were copied,
  // and those whose title is being read, each with what stops the read, in the order they began.
  #titlesWanted: DownloadRecord[] = [];
  readonly #titles = new Map<DownloadRecord, AbortController>();
  // What the page read in a download's run offers, for a choice made again in that run (#806).
  readonly #offeredBy = new WeakMap<DownloadRecord, OfferedMedia>();
  // The ready rows of file hosts' links whose name the service is asked for (#805), one question
  // after the other, each with what stops it.
  readonly #namings = new Map<DownloadRecord, AbortController>();
  #named: Promise<void> = Promise.resolve();
  // The downloads whose page is being read, for their rows to say so (#817).
  readonly #reading = new Set<DownloadRecord>();
  // The downloads a service is asked a direct link for, for the same reason (#852).
  readonly #unlocking = new Set<DownloadRecord>();
  // How many times each has failed in this run, for who hears of it (#55).
  readonly #failures = new WeakMap<DownloadRecord, number>();
  // The rows whose title's first try failed with what waiting can mend: the next is their last.
  readonly #titleTriedOnce = new WeakSet<DownloadRecord>();
  // Every title read until it has settled, a stopped one included: `close()` waits for them, as
  // for a download, so that yt-dlp has ended and its folder is gone when the engine exits.
  readonly #titleReads = new Set<Promise<void>>();
  // Every removal until it has ended: `close()` waits for them before its last save, which would
  // otherwise keep a row whose part file the removal then throws away.
  readonly #removals = new Set<Promise<void>>();
  // Set once `close()` has waited for every removal and begins its last save: a removal from then
  // on is refused, since the state it would change is already taken.
  #lastSaveBegun = false;
  // The pages being read for downloads: they and the titles share the queue's limit.
  #pageReads = 0;
  // The downloads begun that may still read theirs: each holds a turn no title takes, for the page
  // would stop it (#902).
  readonly #pagesToRead = new Set<DownloadRecord>();
  // Set at the first moment of `close()`: no title is read from then on.
  #stopping = false;
  // They are opened one after the other: a paste of many is not as many questions at once.
  #openings: Promise<void> = Promise.resolve();
  #settings: Settings;
  #chosenFolder: { readonly id: string; readonly directory: string } | undefined;
  // The last press of "Download all" in the extension: its links may come in several requests, one
  // after the other, and are one group (#940).
  #lastPress:
    { readonly press: string; readonly group: GroupRecord; readonly addedAt: string } | undefined;
  readonly #running = new Map<string, Running>();
  #version = 0;
  #waiters: (() => void)[] = [];
  #busy = false;
  readonly #busyListeners = new Set<(busy: boolean) => void>();
  #checkpoint: ReturnType<typeof setInterval> | undefined;
  #checkpointing = false;
  #closed = false;
  // When the newest row was added, as the rows say it.
  #lastAddedMs: number;
  // Everything was paused at once (#648): what is added waits, Paused, until `resumeAll`.
  #paused: boolean;
  // Requests under way that stop downloads (#holding): the queue starts nothing meanwhile.
  #held = 0;
  // The downloads sent back to make room for one started now, the last sent back first: the head
  // of the queue, before the list's order (#492). In memory only: a restart queues in list order.
  #ahead: string[] = [];
  // The hosts whose downloads start one at a time, each until one of them comes with no connection
  // refused (#579).
  readonly #crowded = new Set<string>();
  // The hosts and the services that do not answer, each asked again after a wait (#724).
  readonly #waits: Waits;
  #waitOver: ReturnType<typeof setTimeout> | undefined;
  // When each host last sent a byte, and each service gave a link, to any download.
  readonly #heardFrom = new Map<string, number>();
  readonly #waited = new WeakMap<DownloadRecord, Waited>();
  // When the attempts that ended in this error began.
  readonly #failingSince = new WeakMap<object, number>();
  // What the page's reader said of a site that was busy to it, as the link's host was to Scia.
  readonly #busyToBoth = new WeakSet<object>();
  // The starts asked now, one at a time.
  #startingNow: Promise<unknown> = Promise.resolve();
  // Stops listening to the services once closed.
  readonly #unheard: () => void;
  readonly #markDownloaded: MarkDownloaded;
  readonly #markSparse: MarkSparse;
  // One for every connection of every download: the limit is for all of them together.
  readonly #throttle: Throttle;

  constructor(
    deps: ManagerDeps,
    records: DownloadRecord[],
    settings: Settings,
    magnets: MagnetRecord[] = [],
    bundles: BundleRecord[] = [],
    groups: GroupRecord[] = [],
    paused = false,
  ) {
    this.#deps = deps;
    this.#markDownloaded = deps.markDownloaded ?? markerFor(process.platform);
    this.#markSparse = deps.markSparse ?? sparseMarkerFor(process.platform);
    this.#records = records;
    this.#magnets = magnets;
    this.#bundles = bundles;
    this.#groups = groups;
    this.#lastAddedMs = [...records, ...magnets, ...bundles]
      .map(({ createdAt }) => Date.parse(createdAt))
      .filter(Number.isFinite)
      .reduce((latest, at) => Math.max(latest, at), 0);
    this.#paused = paused;
    this.#magnetWatch = new MagnetWatch({
      service: deps.magnets,
      logger: deps.logger,
      ...(deps.magnetPollMs === undefined ? {} : { pollMs: deps.magnetPollMs }),
      records: () => this.#magnets,
      changed: () => {
        this.#changed();
      },
      ready: (record, files) => {
        this.#magnetReady(record, files);
      },
      same: (record) => {
        this.#letGoMagnets([record]);
      },
      torrentOf: (hash) => this.#torrents().read(hash),
    });
    this.#waits = new Waits(deps.waitMs);
    this.#settings = settings;
    this.#throttle = new Throttle(settings.speedLimitBytesPerSecond);
    this.#unheard =
      deps.services?.onChange(() => {
        this.#changed();
      }) ?? (() => undefined);
  }

  static async open(deps: ManagerDeps): Promise<DownloadManager> {
    const state = await deps.store.load();
    // A download is never shown in a group the engine does not know, nor a group with no file.
    const known = new Set((state?.groups ?? []).map((group) => group.id));
    const records = (state?.downloads ?? []).map((record) => ({
      ...record,
      // Running when the engine last stopped, whatever stopped it: it goes on by itself.
      status: record.status === DownloadStatus.Downloading ? DownloadStatus.Queued : record.status,
      group: record.group !== null && known.has(record.group) ? record.group : null,
    }));
    const named = new Set(records.map((record) => record.group));
    const groups = (state?.groups ?? []).filter((group) => named.has(group.id));
    const settings = state?.settings ?? {
      ...DEFAULT_SETTINGS,
      downloadDirectory: deps.defaultDirectory,
    };
    const manager = new DownloadManager(
      deps,
      records,
      settings,
      state?.magnets ?? [],
      state?.bundles ?? [],
      groups,
      state?.paused,
    );
    manager.#schedule();
    // What an engine that ended before it took them off left; nothing waits on it.
    manager.#tidyTorrents();
    // A magnet waited for when the engine stopped is waited for again, never sent again.
    manager.#magnetWatch.wake();
    // A link that was being opened is asked about again; one whose files wait for a choice waits.
    for (const bundle of manager.#bundles) {
      if (bundle.status === BundleStatus.Opening) manager.#openBundle(bundle);
    }
    return manager;
  }

  snapshot(): Snapshot {
    return {
      downloads: this.#records.map((record) => this.#view(record)),
      magnets: this.#magnets.map((record) => this.#magnetView(record)),
      bundles: this.#bundles.map((record) => this.#bundleView(record)),
      groups: this.#groups.map(({ id, name }) => ({ id, name })),
      paused: this.#paused,
      watchClipboard: this.#settings.watchClipboard,
      windowClose: this.#settings.windowClose,
      connectedServices: [...(this.#deps.services?.connected() ?? [])],
      codeConnectFailed: this.#deps.services?.codeConnectFailed() ?? null,
    };
  }

  find(id: string): Download {
    return this.#view(this.#record(id));
  }

  // The version to pass next time. Resolves at once while a download runs (its progress never
  // stops changing), otherwise at the next change — or when `gone` says that whoever asked is
  // no longer there, so that nothing waits here on its behalf.
  nextChange(since: number, gone?: AbortSignal): Promise<number> {
    if (this.#version > since || this.#running.size > 0 || this.#closed || gone?.aborted === true) {
      return Promise.resolve(this.#version);
    }
    return new Promise((resolve) => {
      const wake = () => {
        gone?.removeEventListener('abort', leave);
        resolve(this.#version);
      };
      const leave = () => {
        this.#waiters = this.#waiters.filter((waiter) => waiter !== wake);
        resolve(this.#version);
      };
      this.#waiters.push(wake);
      gone?.addEventListener('abort', leave, { once: true });
    });
  }

  // Whether a download of the person's runs or waits its turn: what the engine's own fetches wait
  // for (docs/adr/0011). A paused, failed or ready download waits for the person, not for the engine.
  isBusy(): boolean {
    return this.#records.some(
      ({ status }) => status === DownloadStatus.Downloading || status === DownloadStatus.Queued,
    );
  }

  // Told each time that changes; answers how to stop being told.
  onBusyChange(listener: (busy: boolean) => void): () => void {
    this.#busy = this.isBusy();
    this.#busyListeners.add(listener);
    return () => {
      this.#busyListeners.delete(listener);
    };
  }

  // Whether the host gives Scia the file it is giving the browser, which may be signed in there.
  // Never for a link a service would be asked for: the browser already has the file itself.
  async reaches({ url, referrer, totalBytes }: TakeDownload): Promise<boolean> {
    const signal = AbortSignal.timeout(REACH_LIMIT_MS);
    try {
      if ((await this.#deps.resolver?.serviceFor(url, signal)) !== undefined) return false;
      const headers = referrer === undefined ? {} : { referer: referrer };
      return (await this.#deps.source.probe(url, headers, signal)).totalBytes === totalBytes;
    } catch {
      return false;
    }
  }

  add(input: {
    readonly urls: readonly string[];
    readonly referrer?: string | undefined;
    // What the browser calls the one link it handed over: it goes before what the host says.
    readonly fileName?: string | undefined;
    // What `chooseFolder` answered; none for the folder of the settings.
    readonly folder?: string | undefined;
    // False for links the person will start.
    readonly start?: boolean | undefined;
    // The page's folder, inside the other (#940).
    readonly pageFolder?: PageFolder | undefined;
  }): Download[] {
    const given = input.fileName === undefined ? undefined : fileNameFromHost(input.fileName);
    const base = this.#folderFor(input.folder);
    const page = input.pageFolder && this.#placeOfPage(base, input.pageFolder);
    const directory = page?.directory ?? base;
    const held = input.start === false;
    // A link that opens into several files is not a download: its files are, once chosen (#181). One
    // not started is opened at its start, as one copied is.
    const urls = input.urls.map((url) => redditImageOf(url) ?? url);
    const bundled = held ? [] : urls.filter((url) => this.#opensIntoSeveral(url));
    const added = urls
      .filter((url) => !bundled.includes(url))
      .map((url) => ({
        ...this.#newRecord(
          url,
          input.referrer ?? null,
          held ? DownloadStatus.Ready : this.#statusOfAdded(),
        ),
        directory,
        ...(given !== undefined && { fileName: given, nameKept: true }),
      }));
    if (page === undefined) this.#records.push(...added);
    else page.take(added);
    for (const url of bundled) this.#addBundle(url, input.referrer ?? null, directory);
    if (bundled.length > 0) this.#deps.logger.info('bundles_added', { links: bundled.length });
    this.#changed();
    if (held) this.#nameReady(added);
    this.#schedule();
    return added.map((record) => this.#view(record));
  }

  // Where the files of a page go, and how they become a group: a new one, or that of the same press.
  #placeOfPage(
    base: string,
    { name, press }: PageFolder,
  ): { readonly directory: string; take(added: DownloadRecord[]): void } {
    const last = this.#lastPress;
    if (last?.press === press && this.#groups.includes(last.group)) {
      const { group, addedAt } = last;
      return {
        directory: group.directory,
        take: (added) => {
          for (const file of added) file.group = group.id;
          this.#standAt(added, addedAt);
        },
      };
    }
    const folder = this.#freeFolder(base, sanitizeFolderName(name));
    const directory = join(base, folder);
    return {
      directory,
      take: (added) => {
        const [first] = added;
        // Each was a link that opens into several, which has a row of its own.
        if (first === undefined) return;
        const group = this.#newGroup(folder, directory, added);
        this.#lastPress = { press, group, addedAt: first.createdAt };
        this.#standAt(added, first.createdAt);
      },
    };
  }

  // The files the person chose, by their place in the list, become downloads in the link's folder;
  // the link leaves the list (docs/adr/0025).
  startBundle(id: string, chosen: readonly number[]): Download[] {
    const record = this.#bundleRecord(id);
    if (record.status !== BundleStatus.Choosing) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Its files are not waiting for a choice.');
    }
    // One at least, each once, each a place it lists: the one rule of a choice (the contract
    // reads its shape alone).
    const files = chosen.map((index) => record.files[index]);
    const listed = files.filter((file) => file !== undefined);
    if (
      listed.length === 0 ||
      listed.length !== chosen.length ||
      new Set(chosen).size !== chosen.length
    ) {
      throw new ManagerError(ManagerRefusal.Invalid, 'Choose one or more of the files it lists.');
    }
    this.#deps.logger.info('bundle_started', { files: listed.length, of: record.files.length });
    return this.#bundleDone(record, listed, true);
  }

  // Scia stops asking about it, or forgets the files it listed.
  removeBundle(id: string): void {
    const record = this.#bundleRecord(id);
    this.#opening.get(id)?.abort();
    this.#bundles = this.#bundles.filter((other) => other !== record);
    this.#changed();
  }

  // The listed links, in one change (#411), their questions stopped: an id the engine does not
  // know is passed over.
  removeBundles(ids: readonly string[]): number {
    const leaving = new Set(this.#listedBundles(ids));
    if (leaving.size === 0) return 0;
    for (const record of leaving) this.#opening.get(record.id)?.abort();
    this.#bundles = this.#bundles.filter((record) => !leaving.has(record));
    this.#changed();
    return leaving.size;
  }

  // A link the service did not open is asked about again.
  retryBundle(id: string): Bundle {
    const record = this.#bundleRecord(id);
    if (record.status !== BundleStatus.Failed) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a link that failed is tried again.');
    }
    this.#retryBundleRecord(record);
    this.#changed();
    this.#openBundle(record);
    return this.#bundleView(record);
  }

  // Every listed link that failed is asked about again, in one change (#411), one question after
  // the other; the others are passed over.
  retryBundles(ids: readonly string[]): number {
    const failed = this.#listedBundles(ids).filter(
      (record) => record.status === BundleStatus.Failed,
    );
    if (failed.length === 0) return 0;
    for (const record of failed) this.#retryBundleRecord(record);
    this.#changed();
    for (const record of failed) this.#openBundle(record);
    return failed.length;
  }

  #retryBundleRecord(record: BundleRecord): void {
    record.status = BundleStatus.Opening;
    record.failure = null;
  }

  // The links main read on the clipboard (#128): those that are files or videos Scia knows are
  // added ready, in the order they were copied, and none starts. A link already in the list —
  // whatever its state — is not added again.
  async offer(urls: readonly string[]): Promise<Download[]> {
    const taken = await Promise.all(
      urls.map(async (url) => ((await this.#isOffered(url)) ? url : undefined)),
    );
    // Read after the wait: another offer may have added some of them meanwhile. A link on a row of
    // its own, waiting for its files to be chosen, is in the list too (#181).
    const known = new Set(
      [...this.#records, ...this.#bundles].map((record) => addressOf(record.url)),
    );
    const added: DownloadRecord[] = [];
    for (const url of taken) {
      if (url === undefined || known.has(addressOf(url))) continue;
      known.add(addressOf(url));
      added.push(this.#newRecord(url, null, DownloadStatus.Ready));
    }
    // How many, never which: what a person copies is theirs.
    this.#deps.logger.info('links_offered', { links: urls.length, added: added.length });
    if (added.length > 0) {
      this.#records.push(...added);
      this.#changed();
    }
    this.#nameReady(added);
    return added.map((record) => this.#view(record));
  }

  // What waits to be started is named at once: a video's page by its title, a file host's link by
  // its file.
  #nameReady(ready: readonly DownloadRecord[]): void {
    this.#readTitlesOf(ready);
    this.#nameThroughService(ready);
  }

  // By the reader of pages (the owner, #285).
  #readTitlesOf(ready: readonly DownloadRecord[]): void {
    if (this.#deps.pageReader === undefined) return;
    this.#titlesWanted.push(
      ...ready.filter((record) => offeredAs(record.url) === Offered.VideoPage),
    );
    this.#readTitles();
  }

  // Magnets for the service to fetch (#137): one already in the list — the same torrent, however
  // it was written — is not added again; if it had failed, it is tried again as given now (#842).
  addMagnets(magnets: readonly string[], folder?: string): Magnet[] {
    const directory = this.#folderFor(folder);
    const listed = new Map(this.#magnets.map((record) => [torrentNamedBy(record), record]));
    const added: MagnetRecord[] = [];
    const again: MagnetRecord[] = [];
    for (const magnet of magnets) {
      const hash = hashOfMagnet(magnet);
      const there = listed.get(hash);
      if (there === undefined) {
        const record = {
          ...this.#newMagnet({ magnet, torrent: null, name: nameOfMagnet(magnet) }),
          directory,
        };
        listed.set(hash, record);
        added.push(record);
      } else if (there.status === MagnetStatus.Failed) {
        this.#giveAgain(there, { magnet, torrent: null });
        if (folder !== undefined) there.directory = directory;
        again.push(there);
      }
    }
    // How many, never which: a magnet names a person's torrent.
    this.#deps.logger.info('magnets_added', {
      magnets: magnets.length,
      added: added.length,
      again: again.length,
    });
    if (added.length + again.length > 0) {
      this.#magnets.push(...added);
      if (again.length > 0) this.#tidyTorrents();
      this.#changed();
      this.#magnetWatch.wake();
    }
    return [...again, ...added].map((record) => this.#magnetView(record));
  }

  // A .torrent file, for the service to fetch (#597): from here it is what a pasted magnet is. One
  // of a torrent already in the list, however it came there, is the row that is there, tried again
  // if it had failed (#842).
  async addTorrent(
    bytes: Uint8Array,
  ): Promise<{ readonly magnet: Magnet; readonly added: boolean }> {
    const torrent = readTorrent(bytes);
    if (torrent === null) {
      throw new ManagerError(ManagerRefusal.NotATorrent, 'The file is not a torrent.');
    }
    const { hash, name } = torrent;
    const listed = () => this.#magnets.find((record) => torrentNamedBy(record) === hash);
    const waits = (row = listed()) => row !== undefined && row.status !== MagnetStatus.Failed;
    // Asked again once the file is kept: two of one torrent at once are one row.
    if (!waits()) await this.#torrents().keep(hash, bytes);
    const there = listed();
    if (there !== undefined) {
      if (!waits(there)) {
        this.#giveAgain(there, { magnet: null, torrent: hash });
        this.#changed();
        this.#magnetWatch.wake();
      }
      return { magnet: this.#magnetView(there), added: false };
    }
    const record = this.#newMagnet({ magnet: null, torrent: hash, name: name ?? hash });
    this.#magnets.push(record);
    // Never its name nor its hash: they say what the person's torrent is.
    this.#deps.logger.info('torrent_added', { bytes: bytes.length });
    this.#changed();
    this.#magnetWatch.wake();
    return { magnet: this.#magnetView(record), added: true };
  }

  #tidyTorrents(): void {
    void this.#deps.torrents?.tidy(() => new Set(this.#magnets.map(({ torrent }) => torrent)));
  }

  #torrents(): TorrentFiles {
    if (this.#deps.torrents === undefined) throw new Error('No folder keeps .torrent files.');
    return this.#deps.torrents;
  }

  #newMagnet(from: Pick<MagnetRecord, 'magnet' | 'torrent' | 'name'>): MagnetRecord {
    return {
      ...from,
      id: (this.#deps.newId ?? randomUUID)(),
      serviceId: null,
      status: MagnetStatus.Sending,
      totalBytes: null,
      downloadedBytes: 0,
      failure: null,
      directory: this.#settings.downloadDirectory,
      createdAt: this.#addedNow(),
    };
  }

  // Off the list, with what was kept to send them again.
  #letGoMagnets(leaving: readonly MagnetRecord[]): void {
    const gone = new Set(leaving);
    this.#magnets = this.#magnets.filter((record) => !gone.has(record));
    for (const record of leaving) this.#magnetWatch.forget(record.id);
    if (leaving.some(({ torrent }) => torrent !== null)) this.#tidyTorrents();
  }

  // Scia stops waiting for it; the service keeps it, as anything the account added elsewhere.
  removeMagnet(id: string): void {
    this.#letGoMagnets([this.#magnetRecord(id)]);
    this.#changed();
  }

  // The listed magnets, in one change (#411): an id the engine does not know is passed over.
  removeMagnets(ids: readonly string[]): number {
    const leaving = this.#listedMagnets(ids);
    if (leaving.length === 0) return 0;
    this.#letGoMagnets(leaving);
    this.#changed();
    return leaving.length;
  }

  // The magnets main read on the clipboard (#139; docs/adr/0017): sent at once, as pasted ones
  // are, while a service is connected; with none, left out — a copy is not a request to connect.
  offerMagnets(magnets: readonly string[]): Magnet[] {
    if (this.#deps.magnets?.hasService() !== true) {
      this.#deps.logger.info('clipboard_magnets_left_out', { magnets: magnets.length });
      return [];
    }
    return this.addMagnets(magnets);
  }

  // A magnet that failed is sent again: the service answers for the same torrent what it has.
  retryMagnet(id: string): Magnet {
    const record = this.#magnetRecord(id);
    if (record.status !== MagnetStatus.Failed) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a magnet that failed is tried again.');
    }
    this.#retryMagnetRecord(record);
    this.#changed();
    this.#magnetWatch.wake();
    return this.#magnetView(record);
  }

  // Every listed magnet that failed is sent again, in one change (#411); the others are passed over.
  retryMagnets(ids: readonly string[]): number {
    const failed = this.#listedMagnets(ids).filter(
      (record) => record.status === MagnetStatus.Failed,
    );
    if (failed.length === 0) return 0;
    for (const record of failed) this.#retryMagnetRecord(record);
    this.#changed();
    this.#magnetWatch.wake();
    return failed.length;
  }

  // What was given now is what is sent: the row may have lost its file, or the service may know the
  // torrent by one and not by the other.
  #giveAgain(record: MagnetRecord, given: Pick<MagnetRecord, 'magnet' | 'torrent'>): void {
    Object.assign(record, given);
    this.#retryMagnetRecord(record);
  }

  #retryMagnetRecord(record: MagnetRecord): void {
    // One taken from the account has nothing to send: the service is asked about it again.
    if (record.magnet === null && record.torrent === null && record.serviceId !== null) {
      record.status = MagnetStatus.Fetching;
    } else {
      record.status = MagnetStatus.Sending;
      record.serviceId = null;
    }
    record.failure = null;
  }

  start(id: string): Download {
    const record = this.#record(id);
    if (!canStart(record.status)) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a ready download starts.');
    }
    this.#queue(record);
    this.#changed();
    this.#schedule();
    return this.#view(record);
  }

  // Every ready download joins the queue, in its order: the queue's limit still holds.
  startReady(): Download[] {
    const ready = this.#records.filter((record) => canStart(record.status));
    this.#startAll(ready);
    return ready.map((record) => this.#view(record));
  }

  startMany(ids: readonly string[]): number {
    return this.#startAll(this.#listed(ids).filter((record) => canStart(record.status)));
  }

  #startAll(records: readonly DownloadRecord[]): number {
    if (records.length === 0) return 0;
    for (const record of records) this.#queue(record);
    this.#changed();
    this.#schedule();
    return records.length;
  }

  // A queued download started at once, sending back to the queue's head the download started most
  // recently when every place is taken (#492). Refused only for what it is when asked: one that
  // left the queue while the others stopped answers that nothing started.
  async startNow(id: string): Promise<StartedNow> {
    if (this.#record(id).status !== DownloadStatus.Queued) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a queued download starts now.');
    }
    return this.startNowMany([id]);
  }

  // One at a time, in the order asked: each chooses what goes back with what runs once the one
  // before has started its downloads.
  startNowMany(ids: readonly string[]): Promise<StartedNow> {
    if (this.#stopping) {
      return Promise.reject(new ManagerError(ManagerRefusal.Conflict, 'Scia is stopping.'));
    }
    // Its turn may come once the engine began to stop: it starts nothing then.
    const turn = this.#startingNow.then(() => {
      if (this.#stopping) throw new ManagerError(ManagerRefusal.Conflict, 'Scia is stopping.');
      return this.#holding(() => this.#startNow(ids));
    });
    this.#startingNow = turn.catch(() => undefined);
    return turn;
  }

  async #startNow(ids: readonly string[]): Promise<StartedNow> {
    // A place is held by a run until it has settled, whatever its record says: a download a list's
    // pause says Paused, or a resume queued again, still runs until its stop ends (#462).
    const queue = this.#records.map(({ id, status }) => ({
      id,
      status: this.#running.has(id) ? DownloadStatus.Downloading : status,
    }));
    const max = this.#settings.maxConcurrentDownloads;
    const { start, sendBack } = sendBackFor({
      queue,
      running: [...this.#running].flatMap(([id, run]) => (run.intent === undefined ? [id] : [])),
      wanted: ids,
      maxConcurrent: max,
    });
    if (start.length === 0) return { count: 0, sentBack: [] };
    const going = sendBack.flatMap((id) => {
      const run = this.#running.get(id);
      return run === undefined ? [] : [{ id, run }];
    });
    await Promise.all(going.map(({ run }) => this.#stop(run, StopIntent.SendBack)));
    // One that completed in its stride is not back in the queue.
    const sentBack = going.flatMap(({ id }) =>
      this.#records.some((record) => record.id === id && record.status === DownloadStatus.Queued)
        ? [id]
        : [],
    );
    let count = 0;
    // Read again after the waits: the engine may be stopping, the limit lowered, a download paused.
    for (const id of start) {
      const record = this.#records.find((each) => each.id === id);
      if (
        this.#stopping ||
        record?.status !== DownloadStatus.Queued ||
        this.#running.has(id) ||
        this.#running.size >= this.#settings.maxConcurrentDownloads
      ) {
        continue;
      }
      this.#start(record);
      count += 1;
    }
    return { count, sentBack };
  }

  // A ready link joins the queue; a folder copied to the clipboard leaves the downloads, opened
  // into its files as a pasted one is (the owner, #181).
  #queue(record: DownloadRecord): void {
    record.status = DownloadStatus.Queued;
    // Its own read names it: the title is not waited for, nor read twice.
    this.#forgetTitle(record);
    if (!this.#opensIntoSeveral(record.url)) return;
    this.#records.splice(this.#records.indexOf(record), 1);
    this.#addBundle(record.url, record.referrer, record.directory);
  }

  async pause(id: string): Promise<Download> {
    const record = this.#record(id);
    if (!canPause(record.status)) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a waiting or running download pauses.');
    }
    const running = this.#running.get(id);
    if (running === undefined) {
      record.status = DownloadStatus.Paused;
      this.#changed();
    } else {
      // A list's pause is stopping it, and a resume queued it meanwhile: the stop keeps that queue
      // (#462), so this pause says Paused itself. Any other run being stopped still says it runs,
      // so that no resume starts a second run beside it.
      if (running.intent === StopIntent.Pause && record.status === DownloadStatus.Queued) {
        record.status = DownloadStatus.Paused;
        this.#changed();
      }
      await this.#stop(running, StopIntent.Pause);
    }
    return this.#view(record);
  }

  // Every listed one that can pause is Paused in one change, the running ones too, before they
  // stop; a download that moved on, or left, is passed over (#214).
  pauseMany(ids: readonly string[]): Promise<number> {
    const listed = this.#listed(ids).filter((record) => canPause(record.status));
    return listed.length === 0 ? Promise.resolve(0) : this.#pauseEach(listed);
  }

  // Every download that runs or waits is Paused, and whatever is added from now on is too (#648).
  // Set before the runs stop: a link added meanwhile waits as well.
  pauseAll(): Promise<number> {
    this.#paused = true;
    return this.#pauseEach(this.#records.filter((record) => canPause(record.status)));
  }

  #pauseEach(listed: readonly DownloadRecord[]): Promise<number> {
    return this.#holding(async () => {
      for (const record of listed) record.status = DownloadStatus.Paused;
      const stops = listed.flatMap((record) => {
        const running = this.#running.get(record.id);
        return running === undefined ? [] : [this.#stop(running, StopIntent.Pause)];
      });
      this.#changed();
      await Promise.all(stops);
      // Read after the waits: a run may have completed in its stride while it was being stopped.
      return listed.filter((record) => record.status !== DownloadStatus.Completed).length;
    });
  }

  resume(id: string): Download {
    const record = this.#record(id);
    if (!canResume(record.status)) {
      throw new ManagerError(ManagerRefusal.Conflict, 'Only a paused or failed download resumes.');
    }
    this.#requeue(record);
    this.#changed();
    this.#schedule();
    return this.#view(record);
  }

  resumeMany(ids: readonly string[]): number {
    return this.#requeueAll(
      this.#listed(ids).filter((record) => record.status === DownloadStatus.Paused),
    );
  }

  // Every paused download is queued again, whoever paused it, and what is added starts (#648).
  resumeAll(): number {
    this.#paused = false;
    const paused = this.#records.filter((record) => record.status === DownloadStatus.Paused);
    // With none, the pause that ended is a change of its own.
    if (paused.length === 0) this.#changed();
    return this.#requeueAll(paused);
  }

  retryMany(ids: readonly string[]): number {
    return this.#requeueAll(
      this.#listed(ids).filter((record) => record.status === DownloadStatus.Failed),
    );
  }

  #requeueAll(records: readonly DownloadRecord[]): number {
    if (records.length === 0) return 0;
    for (const record of records) this.#requeue(record);
    this.#changed();
    this.#schedule();
    return records.length;
  }

  #requeue(record: DownloadRecord): void {
    // Queued again by the person, it waits in the list's order.
    this.#ahead = this.#ahead.filter((id) => id !== record.id);
    // A link a service or a site gave does not last: after a failure another is asked for.
    if (record.status === DownloadStatus.Failed) {
      record.unlockedUrl = null;
      this.#forgetSource(record);
    }
    record.status = DownloadStatus.Queued;
    record.failure = null;
    record.failureStatus = null;
    // In line with those that wait for the same and were never tried.
    this.#waited.delete(record);
    for (const whom of whomItNeeds(record)) this.#waits.cutShort(whom);
  }

  // The unfinished bytes go; a finished file stays: only the trash action sends it away (#214, #491).
  remove(id: string): Promise<void> {
    return this.#removing(async () => {
      const record = this.#record(id);
      this.#forgetTitle(record);
      const running = this.#running.get(id);
      if (running !== undefined) await this.#stop(running, StopIntent.Remove);
      await this.#throwAway(record);
      // Read after the waits: "Clear completed", or a second removal, may have taken it meanwhile.
      const at = this.#records.indexOf(record);
      if (at === -1) return;
      this.#records.splice(at, 1);
      this.#forgetEmptyGroups();
      this.#changed();
      this.#schedule();
    });
  }

  // Every listed one leaves in one change, its unfinished bytes thrown away; one whose bytes could
  // not be stays, and the first such error is thrown once the others have left (#214).
  removeMany(ids: readonly string[]): Promise<{ count: number; unfinished: number }> {
    const listed = this.#listed(ids);
    if (listed.length === 0) return Promise.resolve({ count: 0, unfinished: 0 });
    return this.#removing(() =>
      this.#holding(async () => {
        for (const record of listed) this.#forgetTitle(record);
        await Promise.all(
          listed.flatMap((record) => {
            const running = this.#running.get(record.id);
            return running === undefined ? [] : [this.#stop(running, StopIntent.Remove)];
          }),
        );
        const thrown = await Promise.allSettled(listed.map((record) => this.#throwAway(record)));
        // Read after the waits: "Clear completed", or another removal, may have taken some meanwhile.
        const present = new Set(this.#records);
        const leaving = new Set(
          listed.filter((record, at) => thrown[at]?.status === 'fulfilled' && present.has(record)),
        );
        const unfinished = [...leaving].filter((record) => isUnfinished(record.status)).length;
        if (leaving.size > 0) {
          const kept = this.#records.filter((record) => !leaving.has(record));
          this.#records.splice(0, this.#records.length, ...kept);
          this.#forgetEmptyGroups();
          this.#changed();
        }
        const refused = thrown.find((result) => result.status === 'rejected');
        if (refused !== undefined) throw refused.reason;
        return { count: leaving.size, unfinished };
      }),
    );
  }

  // What a trash request sends to the system's trash (#491). The unfinished rows leave here, their
  // bytes thrown away as a removal does: nothing is left to restart. A running one is stopped first,
  // so no byte lands in a file being trashed. The finished rows stay until main says their file left
  // (a removal); a group's folder is offered only when no row that stays lies in it.
  trashPlan(ids: readonly string[]): Promise<TrashPlan> {
    return this.#removing(() =>
      this.#holding(async () => {
        const listed = this.#listed(ids);
        const groups = new Set(listed.map((record) => record.group));
        for (const record of listed) this.#forgetTitle(record);
        await Promise.all(
          listed.flatMap((record) => {
            const running = this.#running.get(record.id);
            return running === undefined ? [] : [this.#stop(running, StopIntent.Remove)];
          }),
        );
        // Read after the waits: a run that was stopped may have completed meanwhile.
        const finished = this.#listed(ids).filter(
          (record) => record.status === DownloadStatus.Completed,
        );
        const unfinished = this.#listed(ids).filter(
          (record) => record.status !== DownloadStatus.Completed,
        );
        if (unfinished.length > 0) await this.removeMany(unfinished.map((record) => record.id));
        const staying = new Set(finished);
        const remaining = this.#records.filter((record) => !staying.has(record));
        const folders = this.#groups
          .filter((group) => groups.has(group.id))
          .map((group) => group.directory)
          .filter((directory) =>
            remaining.every((record) => !isWithin(record.directory, directory)),
          )
          .map((directory) => ({
            path: directory,
            subfolders: subfoldersOf(
              directory,
              listed.filter((record) => isWithin(record.directory, directory)),
            ),
          }));
        return {
          files: finished
            .filter((record) => this.#records.includes(record))
            .map((record) => ({ id: record.id, path: join(record.directory, record.fileName) })),
          folders: folders.filter(
            (folder, index) => folders.findIndex((other) => other.path === folder.path) === index,
          ),
        };
      }),
    );
  }

  #removing<T>(work: () => Promise<T>): Promise<T> {
    if (this.#lastSaveBegun) {
      return Promise.reject(new ManagerError(ManagerRefusal.Conflict, 'Scia is stopping.'));
    }
    const removal = work();
    const ended: Promise<void> = removal
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        this.#removals.delete(ended);
      });
    this.#removals.add(ended);
    return removal;
  }

  #listed(ids: readonly string[]): DownloadRecord[] {
    const wanted = new Set(ids);
    return this.#records.filter((record) => wanted.has(record.id));
  }

  // What a removal throws away: a download's unfinished bytes, never a finished file.
  async #throwAway(record: DownloadRecord): Promise<void> {
    if (!record.named || record.status === DownloadStatus.Completed) return;
    await rm(partPathOf(record), { force: true });
    // A stream's pieces, and a pair's picture and sound, kept beside its part file.
    await rm(piecesOf(partPathOf(record)), { recursive: true, force: true });
    await this.#removePair(record);
  }

  // While a request stops downloads, the queue starts none: each stopped run ends by scheduling,
  // which would start the next listed one, and ask a service to unlock it, mid-request.
  async #holding<T>(work: () => Promise<T>): Promise<T> {
    this.#held += 1;
    try {
      return await work();
    } finally {
      this.#held -= 1;
      if (this.#held === 0) this.#schedule();
    }
  }

  // The finished downloads among `ids`, those the person counted (#329), leave the list at once,
  // their files kept, in one change and one save (#215): a remove of each would save the list once
  // per row. A group leaves only whole, once every file of it is finished (#214).
  clearCompleted(ids: readonly string[]): void {
    const counted = new Set(ids);
    const leaves = (record: DownloadRecord) =>
      counted.has(record.id) && record.status === DownloadStatus.Completed;
    const staying = new Set(
      this.#records.filter((record) => !leaves(record)).map((record) => record.group),
    );
    const kept = this.#records.filter(
      (record) => !leaves(record) || (record.group !== null && staying.has(record.group)),
    );
    if (kept.length === this.#records.length) return;
    this.#records.splice(0, this.#records.length, ...kept);
    this.#forgetEmptyGroups();
    this.#changed();
  }

  // The files of one link that opened into several, or of a page, in the folder made for them (#214,
  // #940). Made once the files are, so that their ids come first; each paste its own, though two may
  // share a folder.
  #newGroup(name: string, directory: string, files: readonly DownloadRecord[]): GroupRecord {
    const group = { id: (this.#deps.newId ?? randomUUID)(), name, directory };
    this.#groups.push(group);
    for (const file of files) file.group = group.id;
    return group;
  }

  // A group's files stand where its link was added, in the list and so in the queue (the owner,
  // #214), with its time; a link that opened into one file is added now, at the end.
  #place(added: DownloadRecord[], folder: string | null, root: string, addedAt: string): void {
    if (folder === null) {
      this.#records.push(...added);
      return;
    }
    this.#newGroup(folder, root, added);
    this.#standAt(added, addedAt);
  }

  #standAt(added: DownloadRecord[], addedAt: string): void {
    for (const file of added) file.createdAt = addedAt;
    this.#records.splice(this.#placeOf(addedAt), 0, ...added);
  }

  // The list is kept in the order of adding: the first record added later than this time.
  #placeOf(addedAt: string): number {
    const at = this.#records.findIndex((record) => record.createdAt > addedAt);
    return at === -1 ? this.#records.length : at;
  }

  // Where a group's files are, for main to open (#214).
  groupFolder(id: string): string {
    const group = this.#groups.find((candidate) => candidate.id === id);
    if (group === undefined) throw new ManagerError(ManagerRefusal.NotFound, 'No such group.');
    return group.directory;
  }

  // A group leaves the list with its last file.
  #forgetEmptyGroups(): void {
    const named = new Set(this.#records.map((record) => record.group));
    this.#groups = this.#groups.filter((group) => named.has(group.id));
  }

  settings(): Settings {
    return this.#settings;
  }

  updateSettings(patch: SettingsPatch): Settings {
    this.#settings = {
      ...this.#settings,
      ...(patch.maxConcurrentDownloads === undefined
        ? {}
        : { maxConcurrentDownloads: patch.maxConcurrentDownloads }),
      ...(patch.connectionsPerDownload === undefined
        ? {}
        : { connectionsPerDownload: patch.connectionsPerDownload }),
      // Null is a value here: it lifts the limit.
      ...(patch.speedLimitBytesPerSecond === undefined
        ? {}
        : { speedLimitBytesPerSecond: patch.speedLimitBytesPerSecond }),
      ...(patch.theme === undefined ? {} : { theme: patch.theme }),
      ...(patch.font === undefined ? {} : { font: patch.font }),
      ...(patch.betaUpdates === undefined ? {} : { betaUpdates: patch.betaUpdates }),
      ...(patch.watchClipboard === undefined ? {} : { watchClipboard: patch.watchClipboard }),
      ...(patch.windowClose === undefined ? {} : { windowClose: patch.windowClose }),
    };
    // At once, also for what is already running.
    if (patch.speedLimitBytesPerSecond !== undefined) {
      this.#throttle.limit(patch.speedLimitBytesPerSecond);
    }
    this.#changed();
    this.#schedule();
    return this.#settings;
  }

  // Where what is added from now on goes. A download already in the list keeps its own folder.
  async setDownloadDirectory(directory: string): Promise<Settings> {
    const folder = await this.#usableFolder(directory);
    this.#settings = { ...this.#settings, downloadDirectory: folder };
    this.#changed();
    return this.#settings;
  }

  // A folder for what is added next (#757), known from here by an id. One is kept, the last chosen:
  // its links are added as soon as it is.
  async chooseFolder(directory: string): Promise<string> {
    const folder = await this.#usableFolder(directory);
    const id = randomUUID();
    this.#chosenFolder = { id, directory: folder };
    return id;
  }

  #folderFor(chosen: string | undefined): string {
    if (chosen === undefined) return this.#settings.downloadDirectory;
    if (this.#chosenFolder?.id !== chosen) {
      throw new ManagerError(ManagerRefusal.Conflict, 'No such folder was chosen.');
    }
    return this.#chosenFolder.directory;
  }

  // One download held under a limit of its own (#42), at once when it runs, and kept with it.
  limitSpeed(id: string, bytesPerSecond: number | null): Download {
    const record = this.#record(id);
    if (record.status === DownloadStatus.Completed) {
      throw new ManagerError(ManagerRefusal.Conflict, 'A finished download has no speed.');
    }
    record.speedLimitBytesPerSecond = bytesPerSecond;
    this.#running.get(id)?.throttle.limit(bytesPerSecond);
    this.#changed();
    return this.find(id);
  }

  #allowanceOf(running: Running, expectedBytes: number | null): Allowance {
    return underBoth(
      running.throttle.allowance(expectedBytes),
      this.#throttle.allowance(expectedBytes),
    );
  }

  // One download sent to a folder of its own (#39), while no byte of it is on the disk. The files of
  // a group stay in the group's folder.
  async setDirectory(id: string, directory: string): Promise<Download> {
    const notBegun = () => {
      const record = this.#record(id);
      const waits =
        record.status === DownloadStatus.Ready ||
        record.status === DownloadStatus.Queued ||
        record.status === DownloadStatus.Paused;
      const begun = record.downloadedBytes > 0 || this.#running.has(id);
      if (!waits || begun || record.group !== null) {
        throw new ManagerError(
          ManagerRefusal.Conflict,
          'Only a download that has not begun changes folder.',
        );
      }
      return record;
    };
    notBegun();
    const folder = await this.#usableFolder(directory);
    // It may have begun while the folder was tried.
    const record = notBegun();
    if (folder === record.directory) return this.find(id);
    // One tried before any byte came has a name in the folder it leaves, and an empty part file.
    const left = { ...record };
    record.directory = folder;
    record.named = false;
    record.segments = [];
    record.timeline = null;
    this.#changed();
    await this.#throwAway(left).catch((error: unknown) => {
      this.#deps.logger.warn('empty_part_not_removed', { id, error: describeFailure(error) });
    });
    return this.find(id);
  }

  // The folder, as the system names it: one folder is one string, however it was written. Made if
  // it is not there; one that cannot be made or written to is refused.
  //
  // Writing is proven by writing: a file of Scia's own is made in the folder and removed. What
  // the system answers when asked whether a folder is writable is not the truth on Windows,
  // where it says yes for every folder that exists.
  async #usableFolder(directory: string): Promise<string> {
    if (!isAbsolute(directory)) {
      throw new ManagerError(ManagerRefusal.Invalid, 'The folder has to be an absolute path.');
    }
    const folder = resolve(directory);
    const probe = join(folder, `.scia-${randomUUID()}${PART_SUFFIX}`);
    try {
      await makeFolder(folder);
      await writeFile(probe, '', { flag: 'wx' });
      await rm(probe);
    } catch {
      throw new ManagerError(ManagerRefusal.Invalid, 'The folder cannot be made or written to.');
    }
    return folder;
  }

  // The magnets of the connected service's account, as it lists them (#138; docs/adr/0016): also
  // those added on its site or by other applications. Asked only while the page shows them.
  async accountMagnets(): Promise<AccountMagnet[]> {
    const states = await this.#magnetService().states();
    return states.flatMap((state) =>
      state.stage === 'unreadable'
        ? []
        : [
            {
              id: state.id,
              name: state.name,
              stage: state.stage,
              totalBytes: state.size > 0 ? state.size : null,
              downloadedBytes: state.downloaded,
              bytesPerSecond: state.bytesPerSecond,
              addedAt: state.addedAt === null ? null : new Date(state.addedAt * 1000).toISOString(),
            },
          ],
    );
  }

  // Ready magnets of the account, made magnets of Scia's list as one change: their files become
  // downloads in their folders, as a pasted one's do. The service has them: nothing is sent.
  async takeAccountMagnets(ids: readonly number[]): Promise<AccountMagnetActed[]> {
    const states = new Map(
      (await this.#magnetService().states()).map((state) => [state.id, state]),
    );
    const acted = [...new Set(ids)].map((id): AccountMagnetActed => {
      const state = states.get(id);
      if (state === undefined || state.stage === 'unreadable') {
        return { id, refusal: AccountMagnetRefusal.Gone };
      }
      if (state.stage !== MagnetStage.Ready) return { id, refusal: AccountMagnetRefusal.NotReady };
      // Checked after the service answered: two asks at once take it once.
      if (this.#hasAccountMagnet(id)) return { id, refusal: AccountMagnetRefusal.InList };
      this.#magnets.push({
        ...this.#newMagnet({ magnet: null, torrent: null, name: state.name }),
        serviceId: id,
        status: MagnetStatus.Fetching,
        totalBytes: state.size > 0 ? state.size : null,
        downloadedBytes: state.downloaded,
      });
      return { id, refusal: null };
    });
    const count = acted.filter(({ refusal }) => refusal === null).length;
    this.#deps.logger.info('account_magnets_added', { count, of: acted.length });
    if (count > 0) {
      this.#changed();
      this.#magnetWatch.wake();
    }
    return acted;
  }

  deleteAccountMagnets(ids: readonly number[]): Promise<AccountMagnetActed[]> {
    return this.#changeAccount('deleted', ids, (id) => this.#magnetService().deleteMagnet(id));
  }

  restartAccountMagnets(ids: readonly number[]): Promise<AccountMagnetActed[]> {
    return this.#changeAccount('restarted', ids, (id) => this.#magnetService().restartMagnet(id));
  }

  // One after the other, as the service takes them. A magnet with a row in the list is left as it
  // is: Scia is waiting for it, or its files are there. A service that cannot be asked is the
  // answer to them all, unless it changed some before.
  async #changeAccount(
    done: 'deleted' | 'restarted',
    ids: readonly number[],
    change: (id: number) => Promise<AccountMagnetRefusal | null>,
  ): Promise<AccountMagnetActed[]> {
    const acted: AccountMagnetActed[] = [];
    let trouble: unknown;
    for (const id of new Set(ids)) {
      let refusal: AccountMagnetRefusal | null = AccountMagnetRefusal.NotDone;
      if (this.#hasAccountMagnet(id)) refusal = AccountMagnetRefusal.InList;
      else if (trouble === undefined) {
        try {
          refusal = await change(id);
        } catch (error) {
          if (!(error instanceof ServiceError)) throw error;
          trouble = error;
        }
      }
      acted.push({ id, refusal });
    }
    const count = acted.filter(({ refusal }) => refusal === null).length;
    if (trouble !== undefined && count === 0) throw trouble as Error;
    this.#deps.logger.info('account_magnets_changed', { done, count, of: acted.length });
    return acted;
  }

  #hasAccountMagnet(id: number): boolean {
    return (
      this.#magnets.some((record) => record.serviceId === id) ||
      this.#records.some((record) => record.accountMagnet === id)
    );
  }

  #magnetService(): MagnetService {
    if (this.#deps.magnets === undefined) {
      throw new ServiceError(IntegrationId.AllDebrid, UnlockFailure.NeedsService, 'No service.');
    }
    return this.#deps.magnets;
  }

  #listedMagnets(ids: readonly string[]): MagnetRecord[] {
    const wanted = new Set(ids);
    return this.#magnets.filter((record) => wanted.has(record.id));
  }

  #magnetRecord(id: string): MagnetRecord {
    const record = this.#magnets.find((candidate) => candidate.id === id);
    if (record === undefined) throw new ManagerError(ManagerRefusal.NotFound, 'No such magnet.');
    return record;
  }

  #magnetView(record: MagnetRecord): Magnet {
    return {
      id: record.id,
      accountMagnet: record.serviceId,
      name: record.name,
      status: record.status,
      totalBytes: record.totalBytes,
      downloadedBytes: record.downloadedBytes,
      // Known of a magnet the service is fetching only: one that failed or is sent has none.
      bytesPerSecond: this.#magnetWatch.bytesPerSecond(record.id),
      failure: record.failure,
      createdAt: record.createdAt,
    };
  }

  // Its files become downloads through the service, under the names the magnet gives them, and the
  // magnet leaves the list. Several go each in the magnet's folder and the folders it puts them in;
  // one alone goes straight into the download folder (the owner, #150).
  #magnetReady(record: MagnetRecord, files: readonly MagnetFile[]): void {
    this.#letGoMagnets([record]);
    const alone = files.length === 1;
    // A folder of that name is the magnet's to share, as its files take free names inside it.
    const folderOfItsOwn = () => {
      const [own = FALLBACK_FILE_NAME] = magnetFolders(record.name, []);
      return this.#freeFolder(record.directory, own);
    };
    const folder = alone ? null : folderOfItsOwn();
    const root = folder === null ? record.directory : join(record.directory, folder);
    const rooted = isUnderMagnetFolder(
      record.name,
      files.map((file) => file.folders),
    );
    const added = files.map((file) => {
      const download = this.#newRecord(file.link, null, this.#statusOfAdded());
      download.via = IntegrationId.AllDebrid;
      const under = rooted ? file.folders.slice(1) : file.folders;
      const [, ...folders] = alone ? [] : magnetFolders(record.name, under);
      download.directory = join(root, ...folders);
      download.fileName = fileNameFromHost(file.name) ?? FALLBACK_FILE_NAME;
      download.nameKept = true;
      download.accountMagnet = record.serviceId;
      return download;
    });
    this.#place(added, folder, root, record.createdAt);
    this.#deps.logger.info('magnet_ready', { files: added.length });
    this.#changed();
    this.#schedule();
  }

  // A link the service opens into several files (docs/adr/0025): a file host's folder, which needs
  // a service as any of its host's links does; a protector's or a shortener's link, while a service
  // is connected — with none, it is fetched as it stands, as it always was. A manager with no
  // resolver fetches every link as it stands.
  #opensIntoSeveral(url: string): boolean {
    const { resolver } = this.#deps;
    const kind = bundleKindOf(url);
    if (resolver === undefined || kind === undefined) return false;
    return kind === BundleKind.Folder || resolver.hasService();
  }

  #addBundle(url: string, referrer: string | null, directory: string): void {
    const record: BundleRecord = {
      id: (this.#deps.newId ?? randomUUID)(),
      url,
      referrer,
      name: bundleName(url),
      status: BundleStatus.Opening,
      failure: null,
      files: [],
      unavailable: 0,
      leftOut: 0,
      directory,
      createdAt: this.#addedNow(),
    };
    this.#bundles.push(record);
    this.#openBundle(record);
  }

  // Asked after those before it: one question to the service at a time.
  #openBundle(record: BundleRecord): void {
    const stop = new AbortController();
    this.#opening.set(record.id, stop);
    this.#openings = this.#openings.then(() => this.#open(record, stop.signal));
  }

  async #open(record: BundleRecord, signal: AbortSignal): Promise<void> {
    const { resolver } = this.#deps;
    const mine = () => !signal.aborted && this.#bundles.includes(record);
    try {
      if (!mine() || resolver === undefined) return;
      const opened = await resolver.open(IntegrationId.AllDebrid, record.url, signal);
      if (!mine()) return;
      if (typeof opened === 'string') {
        this.#notOpened(record, opened);
        return;
      }
      this.#deps.logger.info('bundle_opened', {
        id: record.id,
        files: opened.files.length,
        unavailable: opened.unavailable,
        leftOut: opened.leftOut,
      });
      // Each under the name it will have: a name from a host, made safe; none when it gave none.
      const files = opened.files.map(({ link, name, size }) => ({
        link,
        name: fileNameFromHost(name) ?? null,
        size,
      }));
      const [only] = files;
      // A link of one file is that file: nothing to choose (#150 for a magnet).
      if (only !== undefined && files.length === 1 && opened.unavailable === 0) {
        this.#bundleDone(record, [only], false);
        return;
      }
      record.files = files;
      record.unavailable = opened.unavailable;
      record.leftOut = opened.leftOut;
      record.status = BundleStatus.Choosing;
      this.#changed();
    } catch (error) {
      if (!mine()) return;
      this.#notOpened(record, bundleFailureOf(error));
    } finally {
      if (this.#opening.get(record.id)?.signal === signal) this.#opening.delete(record.id);
    }
  }

  // A protector's or a shortener's link is fetched as it stands whatever the service failed for, as
  // it was before #181 (the owner, #181, #282). A file host's folder, whose address is a web page,
  // fails with the cause.
  #notOpened(record: BundleRecord, failure: BundleFailure): void {
    if (bundleKindOf(record.url) === BundleKind.Opener) {
      this.#asItStands(record, failure);
      return;
    }
    record.status = BundleStatus.Failed;
    record.failure = failure;
    this.#deps.logger.warn('bundle_failed', { id: record.id, failure });
    this.#changed();
  }

  // A protector's or a shortener's link the service gave nothing for is a download of the link
  // itself, from the page it was added from, into the folder it was added for.
  #asItStands(record: BundleRecord, failure: BundleFailure): void {
    this.#bundles = this.#bundles.filter((other) => other !== record);
    const download = this.#newRecord(record.url, record.referrer, this.#statusOfAdded());
    download.directory = record.directory;
    this.#records.push(download);
    this.#deps.logger.info('bundle_fetched_as_it_stands', { id: record.id, failure });
    this.#changed();
    this.#schedule();
  }

  // Its files become downloads through the service — in a folder named after the link, or, for a
  // link of one file, in the download folder itself, as a magnet of one file is — and the link
  // leaves the list. Each is known by the service's link to it, as a magnet's file is
  // (docs/adr/0025), under the name the service gave over its host's; with none, its host's.
  #bundleDone(record: BundleRecord, files: readonly BundleFile[], inFolder: boolean): Download[] {
    this.#bundles = this.#bundles.filter((other) => other !== record);
    const folder = inFolder ? this.#freeFolder(record.directory, record.name) : null;
    const root = folder === null ? record.directory : join(record.directory, folder);
    const added = files.map((file) => {
      const download = this.#newRecord(file.link, null, this.#statusOfAdded());
      download.via = IntegrationId.AllDebrid;
      download.directory = root;
      if (file.name !== null) {
        download.fileName = file.name;
        download.nameKept = true;
      }
      return download;
    });
    this.#place(added, folder, root, record.createdAt);
    this.#changed();
    this.#schedule();
    return added.map((download) => this.#view(download));
  }

  #listedBundles(ids: readonly string[]): BundleRecord[] {
    const wanted = new Set(ids);
    return this.#bundles.filter((record) => wanted.has(record.id));
  }

  #bundleRecord(id: string): BundleRecord {
    const record = this.#bundles.find((candidate) => candidate.id === id);
    if (record === undefined) throw new ManagerError(ManagerRefusal.NotFound, 'No such link.');
    return record;
  }

  #bundleView(record: BundleRecord): Bundle {
    return {
      id: record.id,
      name: record.name,
      status: record.status,
      failure: record.failure,
      files: record.files.map(({ name, size }) => ({ name, size: size > 0 ? size : null })),
      unavailable: record.unavailable,
      leftOut: record.leftOut,
      createdAt: record.createdAt,
    };
  }

  // Stops every transfer and writes the state. What was running goes on at the next start.
  async close(): Promise<void> {
    // A link being opened stays so: it is asked about again at the next start.
    for (const stop of this.#opening.values()) stop.abort();
    // A title not read by now is not read: the row keeps its address. Before the first wait, so
    // that a copy that lands while the engine stops starts no reader.
    this.#stopping = true;
    this.#titlesWanted = [];
    for (const stop of [...this.#titles.values(), ...this.#namings.values()]) stop.abort();
    await this.#magnetWatch.close();
    this.#unheard();
    this.#closed = true;
    clearInterval(this.#checkpoint);
    this.#checkpoint = undefined;
    clearTimeout(this.#waitOver);
    const stopping = performance.now();
    const running = [...this.#running.values()];
    await Promise.all([
      // A run already being paused or removed stops as that request said: a download paused is
      // Paused at the next start, not Queued (#472), and one removed leaves the state below.
      ...running.map((each) =>
        each.intent === undefined ? this.#stop(each, StopIntent.Shutdown) : each.settled,
      ),
      Promise.allSettled(this.#titleReads),
    ]);
    // Said before the state is written: an engine its process ends while it stops leaves in the
    // log the step it reached, and how long the downloads took — the last sync of each part file
    // waits on the disk (#428).
    this.#deps.logger.info('downloads_stopped', {
      count: running.length,
      ms: Math.round(performance.now() - stopping),
    });
    // The API is answered until the engine has stopped: a removal asked meanwhile is waited for too.
    while (this.#removals.size > 0) await Promise.allSettled(this.#removals);
    this.#lastSaveBegun = true;
    await this.#save();
    await this.#deps.torrents?.close();
    for (const wake of this.#waiters.splice(0)) wake();
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  // When a row is added: never before the one added last, whose time a clock set back since would
  // pass (#913). The list is kept in this order (`#placeOf`).
  #addedNow(): string {
    const now = this.#now();
    this.#lastAddedMs = now < this.#lastAddedMs ? this.#lastAddedMs + 1 : now;
    return new Date(this.#lastAddedMs).toISOString();
  }

  // What an album's or a post's row opens into is not added: that row runs, let go by the person.
  #statusOfAdded(): DownloadStatus {
    return this.#paused ? DownloadStatus.Paused : DownloadStatus.Queued;
  }

  #newRecord(url: string, referrer: string | null, status: DownloadStatus): DownloadRecord {
    return {
      id: (this.#deps.newId ?? randomUUID)(),
      url,
      referrer,
      directory: this.#settings.downloadDirectory,
      fileName: fileNameFromUrl(url),
      title: null,
      named: false,
      status,
      totalBytes: null,
      resumable: false,
      validator: null,
      segments: [],
      downloadedBytes: 0,
      failure: null,
      failureStatus: null,
      via: null,
      unlockedUrl: null,
      video: null,
      fromPage: false,
      joinRefused: false,
      webmJoinRefused: false,
      streamJoinRefused: false,
      timeline: null,
      nameKept: false,
      group: null,
      accountMagnet: null,
      postItem: null,
      createdAt: this.#addedNow(),
      completedAt: null,
      unmarked: false,
      speedLimitBytesPerSecond: null,
    };
  }

  // A file by its name, a video's page on a site Scia knows, or a file host's link: the service
  // connected says so, or — none connected — AllDebrid's public list does (docs/adr/0006). What
  // the service cannot say within its limit is left out.
  async #isOffered(url: string): Promise<boolean> {
    // A file host's folder is offered while a service is connected, and opened only at its Start
    // (the owner, #181): nothing is asked of the service for a copy. A protector's or a
    // shortener's link is any link here, and goes through the redirector at its Start.
    if (bundleKindOf(url) === BundleKind.Folder) return this.#deps.resolver?.hasService() === true;
    if (offeredAs(url) !== undefined) return true;
    const { resolver } = this.#deps;
    if (resolver === undefined) return false;
    try {
      const signal = AbortSignal.timeout(OFFER_HOST_LIMIT_MS);
      return (await resolver.serviceFor(url, signal)) !== undefined;
    } catch (error) {
      return error instanceof ServiceError && error.failure === UnlockFailure.NeedsService;
    }
  }

  #record(id: string): DownloadRecord {
    const record = this.#records.find((candidate) => candidate.id === id);
    if (record === undefined) throw new ManagerError(ManagerRefusal.NotFound, 'No such download.');
    return record;
  }

  #failuresOf(record: DownloadRecord): number {
    return this.#failures.get(record) ?? 0;
  }

  #recordBytes(record: DownloadRecord, running: Running, count: number): void {
    // Never the system's clock: set back, it would keep every byte since in the speed (#821).
    const now = performance.now();
    running.heardAt = now;
    this.#answered(hostKey(record));
    running.meter.record(count, now);
    running.smoothed.record(count, now);
  }

  // Whom it waited for is there again: the others that wait for it start too.
  #answered(whom: string): void {
    this.#heardFrom.set(whom, performance.now());
    if (this.#waits.end(whom)) this.#schedule();
  }

  // Whom a download of the queue waits for, when one it needs does not answer.
  #awaited(record: DownloadRecord): string | undefined {
    return whomItNeeds(record).find((whom) => this.#waits.causeOf(whom) !== undefined);
  }

  #waitingFor(record: DownloadRecord): WaitCause | null {
    if (record.status !== DownloadStatus.Queued) return null;
    const whom = this.#awaited(record);
    return whom === undefined ? null : (this.#waits.causeOf(whom) ?? null);
  }

  #view(record: DownloadRecord): Download {
    const running = this.#running.get(record.id);
    const progress = progressOf(running?.task) ?? record;
    const now = performance.now();
    const bytesPerSecond = running?.meter.bytesPerSecond(now) ?? 0;
    const left = bytesLeft(
      record.totalBytes,
      'wholeBytes' in progress
        ? (progress.wholeBytes ?? progress.downloadedBytes)
        : progress.downloadedBytes,
      progress.timeline,
    );
    return {
      id: record.id,
      url: record.url,
      fileName: record.fileName,
      // Once the file is named, its name says what the video is.
      title: record.named ? null : record.title,
      directory: record.directory,
      kind: kindOf(record),
      status: record.status,
      totalBytes: record.totalBytes,
      downloadedBytes: progress.downloadedBytes,
      bytesPerSecond,
      smoothedBytesPerSecond: running?.smoothed.bytesPerSecond(now) ?? 0,
      ...(left === null || running === undefined || record.status !== DownloadStatus.Downloading
        ? { etaSeconds: null, stalled: false }
        : estimateLeft(left, running.smoothed, now)),
      resumable: record.resumable,
      segments: progress.segments,
      failure: record.failure,
      failureStatus: record.failureStatus,
      failures: this.#failuresOf(record),
      waiting: this.#waitingFor(record),
      work: record.status === DownloadStatus.Downloading ? this.#workOf(record) : null,
      via: record.via,
      media: record.video?.media ?? null,
      timeline: progress.timeline,
      group: record.group,
      accountMagnet: record.accountMagnet,
      folder:
        record.status === DownloadStatus.Ready && bundleKindOf(record.url) === BundleKind.Folder,
      createdAt: record.createdAt,
      completedAt: record.completedAt,
      unmarked: record.unmarked,
      speedLimitBytesPerSecond: record.speedLimitBytesPerSecond,
    };
  }

  #workOf(record: DownloadRecord): DownloadWork | null {
    if (this.#unlocking.has(record)) return DownloadWork.Unlocking;
    if (this.#reading.has(record)) return DownloadWork.ReadingPage;
    const task = this.#running.get(record.id)?.task;
    const isMaking = task !== undefined && !(task instanceof DownloadTask) && task.isMaking;
    return isMaking ? DownloadWork.MakingFile : null;
  }

  #changed(): void {
    this.#version += 1;
    for (const wake of this.#waiters.splice(0)) wake();
    const busy = this.isBusy();
    if (busy !== this.#busy) {
      this.#busy = busy;
      for (const listener of this.#busyListeners) listener(busy);
    }
    // Once the engine stops, its last save writes what changed: a write begun after it would land
    // after the engine, and the folder, are gone (#359).
    if (!this.#closed) void this.#save();
  }

  async #save(): Promise<void> {
    try {
      await this.#deps.store.save({
        version: 1,
        settings: this.#settings,
        downloads: this.#records,
        magnets: this.#magnets,
        bundles: this.#bundles,
        groups: this.#groups,
        paused: this.#paused,
      });
    } catch (error) {
      this.#deps.logger.error('state_not_saved', { error: describeFailure(error) });
    }
  }

  #schedule(): void {
    if (this.#closed || this.#held > 0) return;
    const queued = new Set(
      this.#records.flatMap(({ id, status }) => (status === DownloadStatus.Queued ? [id] : [])),
    );
    this.#ahead = this.#ahead.filter((id) => queued.has(id));
    const now = performance.now();
    this.#waits.keepOnly(
      new Set(this.#records.filter(({ status }) => isUnderWay(status)).flatMap(whomItNeeds)),
    );
    // One of a host that did not answer is tried, and the others once it has brought a byte: each in
    // its turn, for the trouble may be of the first alone.
    const alone = new Set(this.#crowded);
    const order = this.#inTurn(queueOrder(this.#records, this.#ahead)).flatMap((record) => {
      const { id, status } = record;
      const awaited = this.#awaited(record);
      if (awaited === undefined) return [{ id, status, host: hostOf(record) }];
      if (status === DownloadStatus.Queued && !this.#waits.isOver(awaited, now)) return [];
      alone.add(awaited);
      return [{ id, status, host: awaited }];
    });
    this.#wakeFor(this.#waits.nextInMs(now));
    const waiting = alone.size === 0 ? order : oneAtATime(order, alone);
    for (const id of nextToStart(waiting, this.#settings.maxConcurrentDownloads)) {
      this.#start(this.#record(id));
    }
    this.#keepCheckpointing();
    // The queue's limit may have grown.
    this.#readTitles();
  }

  // The queue, where those that wait for the same take each other's places: the one tried the
  // longest ago comes first.
  #inTurn(order: readonly DownloadRecord[]): DownloadRecord[] {
    const places = new Map<string, DownloadRecord[]>();
    const whomOf = (record: DownloadRecord) =>
      record.status === DownloadStatus.Queued ? this.#awaited(record) : undefined;
    for (const record of order) {
      const whom = whomOf(record);
      if (whom !== undefined) places.set(whom, [...(places.get(whom) ?? []), record]);
    }
    const triedAt = (record: DownloadRecord) => this.#waited.get(record)?.at ?? -Infinity;
    for (const waiting of places.values()) {
      waiting.sort((a, b) => (triedAt(a) === triedAt(b) ? 0 : triedAt(a) - triedAt(b)));
    }
    return order.map((record) => {
      const whom = whomOf(record);
      return (whom === undefined ? undefined : places.get(whom)?.shift()) ?? record;
    });
  }

  #wakeFor(ms: number | undefined): void {
    clearTimeout(this.#waitOver);
    if (ms === undefined) return;
    this.#waitOver = setTimeout(() => {
      this.#schedule();
    }, Math.ceil(ms));
    this.#waitOver.unref();
  }

  // The titles wanted are read as the queue's limit makes room for them (#285): a title takes a turn
  // only while yt-dlp reads fewer pages than the queue starts downloads, those being read for
  // downloads, or about to be (#902), counted with the titles. A download never waits for a title
  // (`#yieldToPage`).
  #readTitles(): void {
    const reader = this.#deps.pageReader;
    if (reader === undefined || this.#stopping) return;
    const taken = () => this.#pageReads + this.#pagesToRead.size + this.#titles.size;
    while (taken() < this.#settings.maxConcurrentDownloads) {
      const record = this.#titlesWanted.shift();
      if (record === undefined) return;
      const stop = new AbortController();
      this.#titles.set(record, stop);
      const read: Promise<void> = this.#readTitle(reader, record, stop.signal).finally(() => {
        // A read stopped and begun again has another entry, which is not this one's to take.
        if (this.#titles.get(record) === stop) this.#titles.delete(record);
        this.#titleReads.delete(read);
        this.#readTitles();
      });
      this.#titleReads.add(read);
    }
  }

  // A download's page about to be read takes the turn of the newest title, which waits again
  // first in line: yt-dlp never reads more pages at once than the queue starts downloads, and the
  // download does not wait. The title stopped is read again from its start.
  #yieldToPage(): void {
    for (const [record, stop] of [...this.#titles].reverse()) {
      if (this.#pageReads + this.#titles.size <= this.#settings.maxConcurrentDownloads) return;
      stop.abort();
      this.#titles.delete(record);
      this.#titlesWanted.unshift(record);
    }
  }

  // Read when the row was added, and once more after what waiting can mend — a busy site, no
  // answer in time (#399) — after the engine's first wait before a retry. Any other failure keeps
  // the address, and nothing is asked again. A read stopped for a download's page and read again
  // keeps what its first try met.
  async #readTitle(reader: PageReader, record: DownloadRecord, signal: AbortSignal): Promise<void> {
    for (;;) {
      try {
        const title = await reader.readTitle(record.url, signal);
        // Started, removed or stopped meanwhile: what the read answers all the same is not kept.
        if (signal.aborted) return;
        record.title = title ?? null;
        this.#deps.logger.info('ready_title_read', { id: record.id, title: title !== undefined });
        this.#changed();
        return;
      } catch (error) {
        if (signal.aborted) return;
        const failure = error instanceof PageError ? error.failure : 'unknown';
        const again = failure === PageFailure.SiteBusy && !this.#titleTriedOnce.has(record);
        // What failed, never the page nor what it is called: what a person copies is theirs.
        this.#deps.logger.info('ready_title_not_read', { id: record.id, failure, again });
        if (!again) return;
        this.#titleTriedOnce.add(record);
      }
      try {
        await sleep((this.#deps.retryDelayMs ?? defaultRetryDelayMs)(1), undefined, { signal });
      } catch {
        return;
      }
    }
  }

  // By the connected service, which says what a link is without unlocking it (the owner, #296). A
  // folder is opened at its Start, and what Scia reads itself goes to no service.
  #nameThroughService(ready: readonly DownloadRecord[]): void {
    const { resolver, bunkr } = this.#deps;
    if (resolver?.hasService() !== true || this.#stopping) return;
    for (const record of ready) {
      const { url } = record;
      const readHere =
        offeredAs(url) === Offered.VideoPage ||
        driveAddressOf(url) !== undefined ||
        bunkr?.isFile(url) === true ||
        bunkr?.isAlbum(url) === true;
      if (readHere || bundleKindOf(url) !== undefined) continue;
      const stop = new AbortController();
      this.#namings.set(record, stop);
      this.#named = this.#named.then(() =>
        stop.signal.aborted ? undefined : this.#nameOf(resolver, record, stop.signal),
      );
    }
  }

  async #nameOf(
    resolver: LinkResolver,
    record: DownloadRecord,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const service = await resolver.serviceFor(record.url, signal);
      if (service === undefined) return;
      const said = await resolver.nameOf(service, record.url, signal);
      // Started, removed or stopped meanwhile: what is answered all the same is not kept.
      if (signal.aborted) return;
      const name = said === undefined ? undefined : fileNameFromHost(said);
      this.#deps.logger.info('ready_link_named', { id: record.id, named: name !== undefined });
      if (name === undefined) return;
      // Never the file's name, which the start gives: started without the service, the link may
      // answer a page, which is not the film the service named.
      record.title = name;
      this.#changed();
    } catch (error) {
      if (signal.aborted) return;
      // The row keeps its address, and nothing is asked again: its Start asks the service anew.
      const failure = error instanceof ServiceError ? error.failure : 'unknown';
      this.#deps.logger.info('ready_link_not_named', { id: record.id, failure });
    } finally {
      this.#namings.delete(record);
    }
  }

  // A row that starts or leaves wants its title no longer.
  #forgetTitle(record: DownloadRecord): void {
    this.#namings.get(record)?.abort();
    this.#namings.delete(record);
    this.#titlesWanted = this.#titlesWanted.filter((wanted) => wanted !== record);
    this.#titles.get(record)?.abort();
    this.#titles.delete(record);
  }

  #keepCheckpointing(): void {
    if (this.#running.size > 0 && this.#checkpoint === undefined) {
      this.#checkpoint = setInterval(() => {
        void this.#checkpointNow();
      }, this.#deps.checkpointMs ?? CHECKPOINT_MS);
      this.#checkpoint.unref();
    } else if (this.#running.size === 0 && this.#checkpoint !== undefined) {
      clearInterval(this.#checkpoint);
      this.#checkpoint = undefined;
    }
  }

  // The state file never claims a byte the disk does not hold: a download's task is synced, then
  // what that sync covered is kept, then written (#347).
  async #checkpointNow(): Promise<void> {
    if (this.#checkpointing) return;
    this.#checkpointing = true;
    try {
      for (const [id, running] of this.#running) {
        const record = this.#records.find((candidate) => candidate.id === id);
        const task = running.task;
        if (task === undefined || record === undefined) continue;
        try {
          await task.sync();
        } catch {
          continue;
        }
        // A link asked for again meanwhile (#180) gave a new task, maybe of another file: what the
        // old one covered is no part of it. A run that ended kept the same covered() itself.
        if (this.#running.get(id) !== running || running.task !== task) continue;
        this.#keepProgress(record, task);
      }
      // A sync that ended after the engine stopped: the stop's last save wrote the state (#359).
      if (!this.#closed) await this.#save();
    } finally {
      this.#checkpointing = false;
    }
  }

  // Only what a sync covered: a run's own progress counts bytes a power cut can take back (#347).
  #keepProgress(record: DownloadRecord, task: DownloadTask | HlsTask | PairTask): void {
    this.#keep(record, coveredOf(task));
  }

  #keep(record: DownloadRecord, progress: Progress | undefined): void {
    if (progress === undefined) return;
    record.segments = progress.segments;
    record.downloadedBytes = progress.downloadedBytes;
    record.timeline = progress.timeline;
  }

  async #stop(running: Running, intent: StopIntent): Promise<void> {
    running.intent = intent;
    running.controller.abort();
    await running.settled;
  }

  #start(record: DownloadRecord): void {
    this.#ahead = this.#ahead.filter((id) => id !== record.id);
    record.status = DownloadStatus.Downloading;
    record.failure = null;
    record.failureStatus = null;
    const running: Running = {
      controller: new AbortController(),
      meter: new SpeedMeter(),
      smoothed: new SpeedMeter(SMOOTHING_MS),
      throttle: new Throttle(record.speedLimitBytesPerSecond),
      startedAt: performance.now(),
      startedWith: record.downloadedBytes,
      heardAt: undefined,
      task: undefined,
      intent: undefined,
      settled: Promise.resolve(),
    };
    this.#running.set(record.id, running);
    if (offeredAs(record.url) === Offered.VideoPage && !record.video?.source) {
      this.#pagesToRead.add(record);
    }
    running.settled = this.#run(record, running);
    this.#changed();
  }

  async #run(record: DownloadRecord, running: Running): Promise<void> {
    try {
      await this.#downloadPastRefusals(record, running);
      // A stream asks for a refused piece again by itself, and says nothing of it.
      const refused = !(running.task instanceof HlsTask) && running.task?.refused === true;
      if (record.status === DownloadStatus.Completed && !refused) {
        this.#crowded.delete(hostOf(record));
      }
      if (record.status === DownloadStatus.Completed) this.#waits.end(hostKey(record));
    } catch (error) {
      if (running.task !== undefined) this.#keepProgress(record, running.task);
      this.#settle(record, running, error);
    } finally {
      this.#running.delete(record.id);
      this.#offeredBy.delete(record);
      this.#changed();
      this.#schedule();
    }
  }

  // Once in a run, a file its host replaced (#628) is located anew, with the checks of any run, and
  // starts from its first byte (#adopt), or a page is read for another address of its video. A
  // refused join is besides: each container is refused once at most, and never chosen again.
  async #downloadPastRefusals(record: DownloadRecord, running: Running): Promise<void> {
    for (let locatedAnew = false; ;) {
      try {
        await this.#download(record, running, locatedAnew);
        return;
      } catch (error) {
        if (running.controller.signal.aborted) throw error;
        if (error instanceof JoinRefused) {
          this.#deps.logger.info('join_refused', { id: record.id });
          // Nothing the run brought is left: what comes now is judged as at its start.
          running.heardAt = undefined;
          running.startedWith = 0;
          this.#changed();
          continue;
        }
        const replaced = error instanceof FileReplaced;
        const isStale = this.#refusedVideo(record, error) || this.#unfitSinceKept(record, error);
        if (locatedAnew || !(replaced || isStale)) throw error;
        locatedAnew = true;
        if (running.task !== undefined) this.#keepProgress(record, running.task);
        // Its progress is in the record now: the new address may be another file's.
        running.task = undefined;
        if (!replaced) {
          this.#forgetSource(record);
          this.#offeredBy.delete(record);
        }
        this.#deps.logger.info(replaced ? 'file_replaced' : 'page_read_again', { id: record.id });
      }
    }
  }

  // The address a page gave for its video is refused, as one that expired is and as YouTube
  // refuses at times one it has just given (#577): the page is read for another, once a run. Not
  // for an item of a post: every item of a post refused would read the whole post again.
  #refusedVideo(record: DownloadRecord, error: unknown): boolean {
    return (
      record.postItem === null &&
      record.video !== null &&
      record.video.source !== null &&
      error instanceof RemoteError &&
      error.status !== null &&
      EXPIRED.has(error.status)
    );
  }

  // The playlists of a picture and a sound apart, kept from an earlier run, say what no page would
  // have given: an address that expired may answer a page of the web. The page is read again, and
  // the pieces stay.
  #unfitSinceKept(record: DownloadRecord, error: unknown): boolean {
    return record.postItem === null && !this.#offeredBy.has(record) && this.#isUnfit(record, error);
  }

  #isUnfit(record: DownloadRecord, error: unknown): error is PageError {
    const source = record.video?.source;
    const isApart = source?.kind === 'hls' && source.sound !== null;
    return isApart && error instanceof PageError && UNFIT.has(error.failure);
  }

  // The address of a page's video, forgotten with its cookies: what the video is stays, for the row.
  #forgetSource(record: DownloadRecord): void {
    if (record.video !== null) record.video = { ...record.video, source: null };
  }

  // `isAnew`: this run was at its link already.
  async #download(record: DownloadRecord, running: Running, isAnew: boolean): Promise<void> {
    const { signal } = running.controller;
    const kept = record.unlockedUrl;
    const { bunkr } = this.#deps;
    if (bunkr?.isAlbum(record.url) === true) {
      await this.#openAlbum(record, bunkr, signal);
      return;
    }
    let located: Located;
    try {
      located = await this.#locate(record, signal, isAnew);
    } catch (error) {
      if (!(error instanceof PostRead)) throw error;
      // A pause, a removal or a shutdown while the post was read: nothing is added. A reader may
      // answer after its stop — yt-dlp keeps its answer while its run's folder is removed.
      signal.throwIfAborted();
      this.#openPost(record, error.post);
      return;
    } finally {
      this.#pagesToRead.delete(record);
      this.#readTitles();
    }
    const { url, headers, cookies, remote, kind, requestBytes } = located;
    // A stream of its own — named, with pieces kept — that a new reading made a file or a pair:
    // its pieces are of nothing now. Never another download's: a name not yet final is no one's.
    if (kind !== 'hls' && record.named && record.timeline !== null) {
      await this.#removePieces(record);
    }
    // So are the picture and the sound of a pair that a new reading made something else: a
    // page's video only, the one kind of download that is ever a pair.
    if (kind !== 'pair' && record.named && record.fromPage) await this.#removePair(record);
    await makeFolder(record.directory).catch((error: unknown) => {
      throw new DiskError('The folder could not be made.', { cause: error });
    });
    if (kind === 'hls' || remote === null) {
      await this.#runStream(record, running, located, signal);
      return;
    }
    if (located.sound !== undefined) {
      await this.#runPair(
        record,
        running,
        { url, headers, cookies, remote, requestBytes },
        located.sound,
        signal,
      );
      return;
    }
    this.#adopt(record, remote);
    const givenAgain = kept !== null && record.unlockedUrl !== kept;
    const given = { url, headers, cookies, requestBytes };
    await this.#runFile(record, running, given, givenAgain, signal);
    await this.#finish(record);
  }

  // An album read (docs/adr/0024): it leaves the list, and its files take its place, each a
  // download of its own page, in a folder named after the album — the first free name beside it
  // when a file stands under that name; a folder of that name is shared, as its files take free
  // names inside it, a magnet's rule. Each is named as the album names it, a name from a host.
  async #openAlbum(record: DownloadRecord, bunkr: Bunkr, signal: AbortSignal): Promise<void> {
    // A pause, a removal or a shutdown while the page is read: nothing is added, also when the page
    // had just been read.
    const album = await bunkr.readAlbum(record.url, signal);
    signal.throwIfAborted();
    const folder = this.#freeFolder(record.directory, sanitizeFolderName(album.name));
    const root = join(record.directory, folder);
    const files = album.files.map((file) => {
      const download = this.#newRecord(file.url, null, DownloadStatus.Queued);
      download.directory = root;
      const named = file.name === undefined ? undefined : fileNameFromHost(file.name);
      if (named !== undefined) {
        download.fileName = named;
        download.nameKept = true;
      }
      download.createdAt = record.createdAt;
      download.speedLimitBytesPerSecond = record.speedLimitBytesPerSecond;
      return download;
    });
    // An album of one file is a plain row, its file still in the album's folder (the owner, #214).
    if (files.length >= 2) this.#newGroup(folder, root, files);
    this.#records.splice(this.#records.indexOf(record), 1, ...files);
    // How many, never which: an album is a person's.
    this.#deps.logger.info('album_read', { files: files.length });
  }

  // A file's bytes, from those already on the disk. A direct link a service gave, or Bunkr signed
  // (docs/adr/0024), that expires on the way is asked for again, and the download goes on from its
  // bytes on the new one — or from the first byte, if the new link is another file or its host
  // serves no ranges (#adopt). Only for a link that brought bytes the download keeps: one that
  // expires before its first byte, or a link given again on which the download started from the
  // first byte, fails the download, as each request to the service can count against what the
  // account is allowed of a host (docs/adr/0022). `givenAgain`: the link was given again in this run, at its first probe.
  async #runFile(
    record: DownloadRecord,
    running: Running,
    given: MediaSource,
    givenAgain: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    let last = givenAgain && record.downloadedBytes === 0;
    for (let link = given; ;) {
      let brought = 0;
      const task = new DownloadTask({
        source: this.#deps.source,
        url: link.url,
        headers: link.headers,
        cookies: link.cookies,
        partPath: partPathOf(record),
        totalBytes: record.totalBytes,
        resumable: record.resumable,
        connections: this.#settings.connectionsPerDownload,
        segments: record.segments,
        requestBytes: link.requestBytes,
        onBytes: (count) => {
          brought += count;
          this.#recordBytes(record, running, count);
        },
        allowance: (expectedBytes) => this.#allowanceOf(running, expectedBytes),
        markSparse: this.#sparseFor(record),
        ...(this.#deps.retryDelayMs === undefined ? {} : { retryDelayMs: this.#deps.retryDelayMs }),
        ...(this.#deps.growthRule === undefined ? {} : { growthRule: this.#deps.growthRule }),
      });
      running.task = task;
      this.#changed();
      try {
        await task.run(signal);
        this.#keepProgress(record, task);
        return;
      } catch (error) {
        // A pause that lands between the refusal and here: the service is not asked while the
        // download stops.
        if (last || brought === 0 || signal.aborted || !this.#expired(record, error)) {
          throw this.#isOfBunkr(record) ? ofTheSitesLink(error) : error;
        }
        this.#keepProgress(record, task);
      }
      const again = await this.#linkAgain(record, link, signal);
      this.#adopt(record, again.remote);
      link = again;
      last = record.downloadedBytes === 0;
    }
  }

  // Another link of the same file, and what its host says of it: signed by Bunkr, or given by the
  // service.
  async #linkAgain(
    record: DownloadRecord,
    expired: MediaSource,
    signal: AbortSignal,
  ): Promise<MediaSource & { readonly remote: RemoteFile }> {
    const { bunkr } = this.#deps;
    if (bunkr !== undefined && this.#isOfBunkr(record)) {
      this.#deps.logger.info('link_signed_again', { id: record.id });
      return this.#locateBunkrFile(record, bunkr, signal);
    }
    const url = await this.#unlockAgain(record, signal);
    return { ...expired, url, remote: await this.#probe(record, url, expired.headers, signal) };
  }

  #isOfBunkr(record: DownloadRecord): boolean {
    return this.#deps.bunkr?.isFile(record.url) === true;
  }

  // What the host of a link says of its file. A web page from a service's direct link, while the
  // download keeps bytes of another file, is not the file: most likely what is answered for a
  // link that has expired, and never saved over the bytes. A page that is the file those bytes
  // are of — a host that labels the file a page — goes on. With no bytes kept, a page is refused in
  // the place of a file of a known kind alone (#851): what the service unlocked may be one. From a
  // link kept over a pause or a restart (`isKept`) anything else is no more the file than a page is: a
  // link just given says whether it changed (#824).
  async #probe(
    record: DownloadRecord,
    url: string,
    headers: RequestHeaders,
    signal: AbortSignal,
    isKept = false,
    onRefusal?: (error: unknown) => Promise<void>,
  ): Promise<RemoteFile> {
    const remote = await this.#askHost(record, url, headers, signal, undefined, onRefusal);
    if (
      record.via !== null &&
      (remote.isPage || isKept) &&
      record.downloadedBytes > 0 &&
      isAnotherFile(record, remote)
    ) {
      throw new NotTheFile();
    }
    if (record.via !== null && (await this.#isPageInPlace(record, url, headers, remote, signal))) {
      throw new NotTheFile();
    }
    return remote;
  }

  // The host of a direct link a service gave, or Bunkr signed, says the link has expired.
  #expired(record: DownloadRecord, error: unknown): boolean {
    const unlocked =
      this.#deps.resolver !== undefined && record.via !== null && record.unlockedUrl !== null;
    return (
      (unlocked || this.#isOfBunkr(record)) &&
      (error instanceof NotTheFile ||
        (error instanceof RemoteError && error.status !== null && EXPIRED.has(error.status)))
    );
  }

  async #unlockAgain(record: DownloadRecord, signal: AbortSignal): Promise<string> {
    record.unlockedUrl = null;
    this.#deps.logger.info('link_unlocked_again', { id: record.id });
    return this.#address(record, signal);
  }

  // A page's video offered as an HLS stream (docs/adr/0010): named once, of no size known before,
  // made into the part file by its task; its pieces wait beside it, kept across a pause.
  async #runStream(
    record: DownloadRecord,
    running: Running,
    { url, headers, cookies, streamQueries, videoSeconds, formatId, soundApart }: Located,
    signal: AbortSignal,
  ): Promise<void> {
    if (!record.named) {
      record.fileName = this.#freeName(record, record.fileName);
      record.named = true;
    }
    record.totalBytes = null;
    record.validator = null;
    record.resumable = true;
    record.segments = [];
    const task = new HlsTask({
      source: this.#deps.source,
      playlistUrl: url,
      streamQueries: streamQueries ?? null,
      videoSeconds: videoSeconds ?? null,
      headers,
      cookies,
      sound: soundApart ? { ...soundApart, playlistUrl: soundApart.url } : null,
      partPath: partPathOf(record),
      // Pieces of another quality, or of another version of as many lines, are not pieces of this one.
      variant: `${String(record.video?.media.height ?? '')} ${formatId ?? ''}`.trim(),
      connections: this.#settings.connectionsPerDownload,
      onBytes: (count) => {
        this.#recordBytes(record, running, count);
      },
      allowance: (expectedBytes) => this.#allowanceOf(running, expectedBytes),
      ...(this.#deps.retryDelayMs === undefined ? {} : { retryDelayMs: this.#deps.retryDelayMs }),
    });
    await this.#runJoining(record, running, task, 'stream', signal);
    this.#keepProgress(record, task);
    // The mp4's own size: not the pieces', which MPEG-TS weighs more and fMP4 less, its init
    // segment uncounted.
    record.totalBytes = await stat(partPathOf(record)).then(
      (made) => made.size,
      (error: unknown) => {
        throw new DiskError('The made file could not be read.', { cause: error });
      },
    );
    record.downloadedBytes = record.totalBytes;
    await this.#finish(record);
  }

  // A page's picture and its sound offered apart (docs/adr/0021): both fetched, on one line of
  // segments — the picture's bytes, then the sound's — into files beside the part file, then
  // joined into the part file by its task.
  async #runPair(
    record: DownloadRecord,
    running: Running,
    picture: MediaSource & { readonly remote: RemoteFile },
    sound: MediaSource & { readonly remote: RemoteFile },
    signal: AbortSignal,
  ): Promise<void> {
    const ranged = (remote: RemoteFile) => remote.acceptsRanges && remote.totalBytes !== null;
    // Both on one line, as one file of both sizes would be: what the row shows, and what a pause
    // keeps.
    this.#adopt(record, {
      totalBytes:
        picture.remote.totalBytes === null || sound.remote.totalBytes === null
          ? null
          : picture.remote.totalBytes + sound.remote.totalBytes,
      acceptsRanges: ranged(picture.remote) && ranged(sound.remote),
      fileName: undefined,
      validator:
        picture.remote.validator === null && sound.remote.validator === null
          ? null
          : `${picture.remote.validator ?? ''} ${sound.remote.validator ?? ''}`,
      isPage: false,
    });
    const fileOf = (part: MediaSource & { readonly remote: RemoteFile }) => ({
      url: part.url,
      headers: part.headers,
      cookies: part.cookies,
      totalBytes: part.remote.totalBytes,
      resumable: record.resumable,
      requestBytes: part.requestBytes,
    });
    const isWebm = containerOf(record) === 'webm';
    const task = new PairTask({
      source: this.#deps.source,
      picture: fileOf(picture),
      sound: fileOf(sound),
      partPath: partPathOf(record),
      join: isWebm ? joinIntoWebm : joinIntoMp4,
      connections: this.#settings.connectionsPerDownload,
      segments: record.segments,
      onBytes: (count) => {
        this.#recordBytes(record, running, count);
      },
      allowance: (expectedBytes) => this.#allowanceOf(running, expectedBytes),
      markSparse: this.#sparseFor(record),
      ...(this.#deps.retryDelayMs === undefined ? {} : { retryDelayMs: this.#deps.retryDelayMs }),
      ...(this.#deps.growthRule === undefined ? {} : { growthRule: this.#deps.growthRule }),
    });
    await this.#runJoining(record, running, task, isWebm ? 'webm' : 'mp4', signal);
    this.#keepProgress(record, task);
    // The joined file's own size: its movie is made anew, beside the bytes of both.
    record.totalBytes = await stat(partPathOf(record)).then(
      (made) => made.size,
      (error: unknown) => {
        throw new DiskError('The made file could not be read.', { cause: error });
      },
    );
    record.downloadedBytes = record.totalBytes;
    record.segments = [];
    await this.#finish(record);
  }

  async #runJoining(
    record: DownloadRecord,
    running: Running,
    task: HlsTask | PairTask,
    join: Join,
    signal: AbortSignal,
  ): Promise<void> {
    running.task = task;
    this.#changed();
    try {
      await task.run(signal);
    } catch (error) {
      if (
        error instanceof PageError &&
        (error.failure === PageFailure.NotJoined || this.#isPassedOver(record, task, error))
      ) {
        // Its progress is of nothing: neither a checkpoint nor the end of the run keeps it.
        running.task = undefined;
        await this.#refuseJoin(record, join);
        throw new JoinRefused(error);
      }
      throw error;
    }
  }

  // A stream with its sound apart that its playlists make unfit, at the address the page has just
  // given, and of which nothing is kept: refused as one not joined is, for good, so that no later
  // run comes back to it over the bytes of what is taken instead. With no other version on the page
  // it fails with its own cause, and a retry tries it again.
  #isPassedOver(record: DownloadRecord, task: HlsTask | PairTask, error: unknown): boolean {
    const offered = this.#offeredBy.get(record);
    const { downloadedBytes } = coveredOf(task) ?? record;
    if (offered === undefined || downloadedBytes > 0 || !this.#isUnfit(record, error)) return false;
    try {
      const joins = joinsOf(record).filter((join) => join !== 'stream');
      chooseMedia(offered.formats, undefined, { joins });
      return true;
    } catch {
      return false;
    }
  }

  // A join refused is never tried again (#241): the next choice, in this same run, is among one
  // files, streams and the joins of another kind not refused yet. What the pair fetched is of
  // nothing now — gone from the disk, and from the row, so that no byte of it is taken for the next
  // file's — and so is the part file, which a run before the pair may have left (a one file that
  // failed on its way) and the join may have begun. Marked first: a file that will not go fails the
  // download for the disk, keeping the name, and its retry removes them, then falls back. Once all
  // are gone the download holds no byte, and its name is no longer final: the next choice takes a
  // file or a stream of any container, and names the download after it.
  async #refuseJoin(record: DownloadRecord, join: Join): Promise<void> {
    record[REFUSAL_OF[join]] = true;
    record.segments = [];
    record.downloadedBytes = 0;
    record.totalBytes = null;
    await this.#letGoOfPair(record);
  }

  // What a download that holds no byte left on the disk after a refused join — the pair's, or of the
  // stream taken next, its folder of pieces — and then the name is free.
  async #letGoOfPair(record: DownloadRecord): Promise<void> {
    await this.#removePair(record);
    await rm(partPathOf(record), { force: true }).catch((error: unknown) => {
      throw new DiskError('The part file could not be removed.', { cause: error });
    });
    await this.#removePieces(record);
    record.named = false;
  }

  async #removePieces(record: DownloadRecord): Promise<void> {
    await rm(piecesOf(partPathOf(record)), { recursive: true, force: true }).catch(
      (error: unknown) => {
        throw new DiskError('The pieces of the stream could not be removed.', { cause: error });
      },
    );
    record.timeline = null;
  }

  // The picture and the sound of a pair, kept beside its part file.
  async #removePair(record: DownloadRecord): Promise<void> {
    try {
      await rm(pictureOf(partPathOf(record)), { force: true });
      await rm(soundOf(partPathOf(record)), { force: true });
    } catch (error) {
      throw new DiskError('The picture and the sound could not be removed.', { cause: error });
    }
  }

  #settle(record: DownloadRecord, running: Running, error: unknown): void {
    // A refusal is an answer: whoever else waits for them is let go.
    if (error instanceof RemoteError && error.status !== null) this.#waits.end(hostKey(record));
    if (error instanceof ServiceError && !error.passing && record.via !== null) {
      this.#waits.end(serviceKey(record.via));
    }
    if (running.intent === StopIntent.Remove) return;
    if (running.intent === StopIntent.Pause) {
      // A list's pause says Paused before its runs stop, and a resume may come meanwhile: the
      // download it queued again stays queued (#462).
      if (record.status !== DownloadStatus.Queued) record.status = DownloadStatus.Paused;
    } else if (running.intent === StopIntent.Shutdown) {
      record.status = DownloadStatus.Queued;
    } else if (running.intent === StopIntent.SendBack) {
      record.status = DownloadStatus.Queued;
      this.#ahead.unshift(record.id);
    } else if (this.#crowdedOut(record, error)) {
      record.status = DownloadStatus.Queued;
      this.#deps.logger.info('host_busy', { id: record.id });
    } else if (this.#waitsAfter(record, running, error)) {
      record.status = DownloadStatus.Queued;
    } else {
      this.#forgetSource(record);
      record.status = DownloadStatus.Failed;
      this.#failures.set(record, this.#failuresOf(record) + 1);
      record.failure =
        error instanceof RemoteError || error instanceof ServiceError || error instanceof PageError
          ? error.failure
          : error instanceof DiskError
            ? DownloadFailure.Disk
            : DownloadFailure.Network;
      record.failureStatus = error instanceof RemoteError ? error.status : null;
      this.#deps.logger.warn('download_failed', {
        id: record.id,
        failure: record.failure,
        error: describeFailure(error),
      });
    }
  }

  // Whether the download waits for whom did not answer, and does not fail (#724, #726): a service, or
  // its host. Not one of a host that is there, by what it sent another meanwhile; nor one whose bytes
  // a pause loses, which would fetch them all again at each drop with nobody asking.
  #waitsAfter(record: DownloadRecord, running: Running, error: unknown): boolean {
    const now = performance.now();
    const service =
      error instanceof ServiceError && error.passing && record.via !== null
        ? record.via
        : undefined;
    if (service === undefined && !isUnanswered(error)) return false;
    const brought = running.heardAt !== undefined;
    if (brought && !record.resumable) return false;
    const whom = service === undefined ? hostKey(record) : serviceKey(service);
    const heard = this.#heardFrom.get(whom) ?? -Infinity;
    if (service === undefined) {
      const since = running.heardAt ?? this.#failingSince.get(error as object) ?? now;
      if (heard - since >= (this.#deps.hostIsThereMs ?? HOST_IS_THERE_MS)) return false;
    }
    const wentOn = record.downloadedBytes > running.startedWith;
    const before = wentOn ? undefined : this.#waited.get(record);
    const own = !wentOn && heard > running.startedAt;
    const waited = {
      times: (before?.times ?? 0) + 1,
      ofItsOwn: own ? (before?.ofItsOwn ?? 0) + 1 : 0,
      at: now,
    };
    if (waited.ofItsOwn >= MOST_OF_ITS_OWN) return false;
    this.#waited.set(record, waited);
    if (service === undefined && asksForAnother(waited.times)) {
      record.unlockedUrl = null;
      this.#forgetSource(record);
    }
    const cause = service === undefined ? WaitCause.Host : WaitCause.Service;
    // Once, not at every try of a night.
    if (this.#waits.causeOf(whom) === undefined) {
      this.#deps.logger.info('waiting_for_an_answer', { id: record.id, cause });
    }
    this.#waits.begin(whom, cause, running.startedAt, now);
    return true;
  }

  // What a host says of a file, asked again as a range is: after a dropped connection or an error of
  // its own (#725), or when it is busy, as its place may have been another download's until a moment
  // ago. A host already waited for is asked once: a silent one takes half a minute of a place in the
  // queue each time. `onRefusal` is told of each error before the next question; what it throws ends
  // them.
  async #askHost(
    record: DownloadRecord,
    url: string,
    headers: RequestHeaders,
    signal: AbortSignal,
    cookies?: readonly VisitorCookie[],
    onRefusal?: (error: unknown) => Promise<void>,
  ): Promise<RemoteFile> {
    return this.#insist(
      record,
      () => this.#deps.source.probe(url, headers, signal, cookies),
      signal,
      onRefusal,
    );
  }

  async #insist<T>(
    record: DownloadRecord,
    ask: () => Promise<T>,
    signal: AbortSignal,
    onRefusal?: (error: unknown) => Promise<void>,
  ): Promise<T> {
    let since: number | undefined;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await ask();
      } catch (error) {
        since ??= performance.now();
        if (!signal.aborted) await onRefusal?.(error);
        const heals = error instanceof RemoteError && error.retryable;
        const waited = isUnanswered(error) && this.#waits.causeOf(hostKey(record)) !== undefined;
        if (signal.aborted || !heals || waited || attempt >= MAX_ATTEMPTS) {
          if (heals) this.#failingSince.set(error, since);
          throw error;
        }
        const ownMs = (this.#deps.retryDelayMs ?? defaultRetryDelayMs)(attempt);
        await sleep(retryWaitMs(attempt, error, ownMs), undefined, { signal });
      }
    }
  }

  // Whether a web page was answered in the place of a file of a known kind. Its first bytes say it:
  // some hosts label their files as pages. They are asked for only then.
  async #isPageInPlace(
    record: DownloadRecord,
    url: string,
    headers: RequestHeaders,
    remote: RemoteFile,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!remote.isPage) return false;
    const names = knownNamesOf(namesOf(record, remote));
    if (names.length === 0) return false;
    const size = remote.acceptsRanges ? (remote.totalBytes ?? 0) : 0;
    // The size is not said to the source: a page may have another at each request.
    const range = size === 0 ? null : { start: 0, end: Math.min(size, HEAD_BYTES) };
    const head = await this.#insist(
      record,
      () => headOf(this.#deps.source.open(url, headers, range, signal), HEAD_BYTES, signal),
      signal,
    );
    this.#answered(hostKey(record));
    return isPageInPlace(head, names);
  }

  // Refused by a busy host while another download of that host is under way: it waits for it, and
  // the host's downloads start one at a time (#579). Alone and refused, it fails.
  #crowdedOut(record: DownloadRecord, error: unknown): boolean {
    if (!isBusy(error) && !this.#busyToBoth.has(error as object)) return false;
    const host = hostOf(record);
    const another = this.#records.some(
      (other) =>
        other !== record && other.status === DownloadStatus.Downloading && hostOf(other) === host,
    );
    if (another) this.#crowded.add(host);
    return another;
  }

  // Where the bytes are, and how they are asked for. A link whose host answers a web page, or turns
  // Scia away (#869), of a site the page reader knows, is the video the page plays (docs/adr/0009).
  // The page is read when the download first starts; the video it chose is used again after a pause
  // or a restart, and the page is read again after a failure, as a service's link is asked for
  // again. A link that went through a service is not read: the service said what it is.
  async #locate(record: DownloadRecord, signal: AbortSignal, isAnew: boolean): Promise<Located> {
    const drive = driveAddressOf(record.url);
    // One an earlier Scia began, as a page's video or through a service, finishes that way.
    if (drive !== undefined && record.video === null && record.via === null) {
      return this.#locateDriveFile(record, drive, signal);
    }
    if (record.video !== null || record.fromPage) return this.#locateVideo(record, signal);
    const { bunkr } = this.#deps;
    if (bunkr?.isFile(record.url) === true) return this.#locateBunkrFile(record, bunkr, signal);
    const kept = record.unlockedUrl;
    let url = await this.#address(record, signal);
    const headers = headersOf(record);
    // Read once: a page with a name is one that plays no video.
    let isToRead = record.via === null && !record.named;
    const onRefusal = async (error: unknown) => {
      if (!isToRead || !isTurnedAway(error) || isReadByScia(record.url)) return;
      isToRead = false;
      if (await this.#findPastRefusal(record, error, signal)) throw new VideoFound();
    };
    let remote: RemoteFile;
    try {
      // Said to be replaced by its host in this run (#628), the file is another one for sure.
      remote = await this.#probe(record, url, headers, signal, url === kept && !isAnew, onRefusal);
    } catch (error) {
      if (error instanceof VideoFound) return this.#locateVideo(record, signal);
      // A direct link kept from before — a pause, a restart — that expired meanwhile. One the
      // service has just given has brought nothing: it is not asked for again.
      if (url !== kept || !this.#expired(record, error)) throw error;
      url = await this.#unlockAgain(record, signal);
      // The same link once more says nothing new: it is not taken for a changed file.
      remote = await this.#probe(record, url, headers, signal, url === kept);
    }
    const asItStands = { url, headers, remote, kind: 'file', requestBytes: null } as const;
    if (!remote.isPage || record.via !== null) return asItStands;
    if (isToRead && (await this.#readPage(record, signal)) !== undefined) {
      return this.#locateVideo(record, signal);
    }
    const forPrograms = await this.#fileForPrograms(record, url, headers, signal);
    if (forPrograms !== undefined) return forPrograms;
    if (await this.#isPageInPlace(record, url, headers, remote, signal)) throw new PageInPlace();
    return asItStands;
  }

  // Whether the page's reader finds a video where the link's host turned Scia away (#869). It says
  // why not when it knows; else the host's own answer is what the row says.
  async #findPastRefusal(
    record: DownloadRecord,
    refusal: RemoteError,
    signal: AbortSignal,
  ): Promise<boolean> {
    // The host is there: the downloads that waited for it do not wait for this read too.
    if (this.#waits.end(hostKey(record))) this.#schedule();
    try {
      return (await this.#readPage(record, signal, true)) !== undefined;
    } catch (error) {
      if (signal.aborted || error instanceof PostRead) throw error;
      // No folder for its run is a system's error.
      if (!(error instanceof PageError) || error.saidNothing) {
        this.#deps.logger.warn('page_not_read', { id: record.id, error: describeFailure(error) });
        return false;
      }
      if (error.failure === PageFailure.Unreadable) {
        const { failure, retryable, message, status } = refusal;
        throw new RemoteError(failure, retryable, message, {
          ...(status !== null && { status }),
          cause: error,
        });
      }
      if (error.failure === PageFailure.SiteBusy && isBusy(refusal)) this.#busyToBoth.add(error);
      throw error;
    }
  }

  // SourceForge and VideoLAN answer a page to a name that begins with "Mozilla/", as Scia's does,
  // and the file to a program's. The bare name is not the first one said: what the hosts nobody
  // tried make of it is not known.
  async #fileForPrograms(
    record: DownloadRecord,
    url: string,
    asked: RequestHeaders,
    signal: AbortSignal,
  ): Promise<Located | undefined> {
    const { programName } = this.#deps;
    if (programName === undefined) return undefined;
    const headers = { ...asked, 'user-agent': programName };
    try {
      const remote = await this.#askHost(record, url, headers, signal);
      return remote.isPage ? undefined : { url, headers, remote, kind: 'file', requestBytes: null };
    } catch (error) {
      const isRefusal = error instanceof RemoteError && !error.retryable;
      // With bytes of the file on disk, the page would take their place.
      if (signal.aborted || !isRefusal || record.downloadedBytes > 0) throw error;
      return undefined;
    }
  }

  // A file of Bunkr (docs/adr/0024): its page and Bunkr's API are asked at every run for its
  // link, which is kept nowhere, and no service is asked about it. A file pasted by itself is
  // named after its page. What its link lands on is the file, or the run fails: a file server
  // in maintenance answers a video that says so, and a web page is never saved as the file.
  async #locateBunkrFile(
    record: DownloadRecord,
    bunkr: Bunkr,
    signal: AbortSignal,
  ): Promise<Located & { readonly remote: RemoteFile }> {
    if (this.#waits.causeOf(hostKey(record)) !== undefined) await this.#findHost(record, signal);
    const found = await bunkr.locateFile(record.url, signal);
    const named = found.name === undefined ? undefined : fileNameFromHost(found.name);
    if (!record.named && !record.nameKept && named !== undefined) {
      record.fileName = named;
      record.nameKept = true;
    }
    const remote = await this.#askHost(record, found.url, found.headers, signal).catch(
      (error: unknown) => {
        throw ofTheSitesLink(error);
      },
    );
    // The name the link lands on, never the file's own.
    const landed = remote.url === undefined || remote.url === found.url ? '' : remote.url;
    if (isMaintenance(fileNameFromUrl(landed))) {
      throw new RemoteError(PageFailure.SiteBusy, false, 'The file server is in maintenance.');
    }
    if (remote.isPage) {
      throw new RemoteError(AlbumFailure.LinkFailed, false, 'The link answered a web page.');
    }
    return { url: found.url, headers: found.headers, remote, kind: 'file', requestBytes: null };
  }

  // A file of Google Drive (docs/adr/0038): what Google answers in its place — its sign-in, for a
  // file that is not shared, or a page that says why not now — is never saved as the file.
  async #locateDriveFile(
    record: DownloadRecord,
    url: string,
    signal: AbortSignal,
  ): Promise<Located> {
    const remote = await this.#askHost(record, url, {}, signal);
    const refusal = driveRefusalOf(remote);
    if (refusal !== undefined) {
      throw new RemoteError(refusal, false, 'Google answered a page in the place of the file.');
    }
    return { url, headers: {}, remote, kind: 'file', requestBytes: null };
  }

  // One question to the host of a page about to be read, which fails only for no answer: whatever it
  // answers, the page's reader is the one to say it.
  async #findHost(record: DownloadRecord, signal: AbortSignal): Promise<void> {
    try {
      await this.#deps.source.probe(record.url, headersOf(record), signal);
    } catch (error) {
      if (signal.aborted || isUnanswered(error)) throw error;
    }
  }

  async #locateVideo(record: DownloadRecord, signal: AbortSignal): Promise<Located> {
    // A picture and a sound kept from before their join was refused are never fetched again (#241).
    const kept = record.video?.source;
    const refused = JOINS.filter((join) => record[REFUSAL_OF[join]]);
    const keptJoin = kept?.kind === 'hls' ? 'stream' : containerOf(record);
    const isKeptRefused = kept && kept.sound !== null && refused.some((join) => join === keptJoin);
    const usable = isKeptRefused ? undefined : kept;
    const isRefused = refused.some((join) => joinedInto(join) === containerOf(record));
    // What would not go at the refusal, or what a stream taken after it left: the name holds no byte.
    if (!usable && isRefused && record.named && record.downloadedBytes === 0) {
      await this.#letGoOfPair(record);
    }
    const chosen = usable ?? (await this.#chooseAnew(record, signal));
    if (chosen === undefined) {
      throw new PageError(PageFailure.Unreadable, 'The page no longer says what video it plays.');
    }
    // A stream is not probed: its task reads its playlist.
    if (chosen.kind === 'hls') {
      return {
        url: chosen.url,
        headers: chosen.headers,
        cookies: chosen.cookies,
        remote: null,
        kind: 'hls',
        requestBytes: null,
        streamQueries: chosen.streamQueries,
        videoSeconds: chosen.videoSeconds,
        formatId: chosen.formatId,
        soundApart: chosen.sound,
      };
    }
    const { url, headers, cookies, requestBytes } = chosen;
    const remote = await this.#askHost(record, url, headers, signal, cookies);
    if (chosen.kind === 'pair' && chosen.sound !== null) {
      const { sound } = chosen;
      return {
        url,
        headers,
        cookies,
        remote,
        kind: 'pair',
        requestBytes,
        sound: {
          ...sound,
          remote: await this.#askHost(record, sound.url, sound.headers, signal, sound.cookies),
        },
      };
    }
    return { url, headers, cookies, remote, kind: 'file', requestBytes };
  }

  // From what the page said in this run, when a join was refused in it (#806); else from the page,
  // read now.
  async #chooseAnew(record: DownloadRecord, signal: AbortSignal): Promise<VideoSource | undefined> {
    const offered = this.#offeredBy.get(record);
    if (offered !== undefined && joinsOf(record).length < JOINS.length) {
      return this.#choose(record, offered);
    }
    // With the line down the reader would say the site is busy, which nobody waits for.
    await this.#findHost(record, signal);
    return this.#readPage(record, signal);
  }

  // A post of several items read (#208): it leaves the list, and its items take its place, each a
  // download of the post's link that knows its item (`postItem`), with what this read chose for
  // it — not read again until a retry — in a folder named after the post, the first free name
  // beside it, grouped when there are two or more, as an album's files are (docs/adr/0024). An
  // item that cannot be taken fails on its own row; the others go on.
  #openPost(record: DownloadRecord, post: PagePost): void {
    const title = post.title?.trim();
    const folder = this.#freeFolder(
      record.directory,
      sanitizeFolderName(title === undefined || title === '' ? UNTITLED : title),
    );
    const root = join(record.directory, folder);
    const count = post.items.length;
    const items = post.items.map((item) => {
      const download = this.#newRecord(record.url, record.referrer, DownloadStatus.Queued);
      download.directory = root;
      download.createdAt = record.createdAt;
      download.speedLimitBytesPerSecond = record.speedLimitBytesPerSecond;
      download.postItem = { id: item.id, place: item.place };
      // A post's item, read from a page: never fetched as one, also when its `video` is refused.
      download.fromPage = true;
      download.fileName = itemFileName(post.title, item.place, count);
      try {
        if ('failure' in item) throw new PageError(item.failure, 'The item cannot be taken.');
        const { formats } = item.media;
        const nameOf = (ext: string) => itemFileName(post.title, item.place, count, ext);
        const chosen = chooseMedia(formats);
        download.video = { media: chosen.info, source: videoSourceOf(chosen) };
        download.fileName = nameOf(chosen.info.ext);
        this.#offeredBy.set(download, { formats, nameOf });
      } catch (error) {
        if (!(error instanceof PageError)) throw error;
        download.status = DownloadStatus.Failed;
        download.failure = error.failure;
      }
      return download;
    });
    if (items.length >= 2) this.#newGroup(folder, root, items);
    this.#records.splice(this.#records.indexOf(record), 1, ...items);
    // How many, never which: a post is a person's.
    this.#deps.logger.info('post_read', { items: items.length });
  }

  // Once more after the engine's first wait, from a site that is busy (#837), as a title is (#399).
  // Not for a refusal a session would open, which no wait does, nor for an item of a post, each of
  // which reads the whole post. Nor is a reader that ran out of its time run twice for a link its
  // host refused (#869).
  async #readPastBusy(
    reader: PageReader,
    record: DownloadRecord,
    signal: AbortSignal,
    isRefused: boolean,
  ): Promise<PageMedia | PagePost | undefined> {
    try {
      return await reader.read(record.url, signal);
    } catch (error) {
      const isBusySite =
        error instanceof PageError && error.failure === PageFailure.SiteBusy && !error.mendable;
      if (signal.aborted || !isBusySite || record.postItem !== null) throw error;
      if (isRefused && error.saidNothing) throw error;
    }
    this.#deps.logger.info('page_read_again', { id: record.id });
    await sleep((this.#deps.retryDelayMs ?? defaultRetryDelayMs)(1), undefined, { signal });
    return reader.read(record.url, signal);
  }

  // The video the page plays, into the record: undefined when there is no reader, or when the
  // page is not of a site it knows or plays no video. A video it finds and Scia cannot fetch is a
  // PageError. Read again for a download whose name is final, it keeps the container that name
  // carries: its part file holds that container's bytes.
  async #readPage(
    record: DownloadRecord,
    signal: AbortSignal,
    isRefused = false,
  ): Promise<VideoSource | undefined> {
    const reader = this.#deps.pageReader;
    if (reader === undefined) return undefined;
    this.#pagesToRead.delete(record);
    this.#pageReads += 1;
    this.#reading.add(record);
    this.#yieldToPage();
    const { postItem } = record;
    // A failed row says which page it was (#205). An item of a post is named after its place.
    const keepTitle = (title: string | undefined) => {
      if (postItem === null) record.title = titleOfVideo(title ?? '') ?? record.title;
    };
    let found: PageMedia | PagePost | undefined;
    try {
      found = await this.#readPastBusy(reader, record, signal, isRefused);
    } catch (error) {
      if (error instanceof PageError) keepTitle(error.title);
      throw error;
    } finally {
      this.#pageReads -= 1;
      this.#reading.delete(record);
      this.#readTitles();
    }
    if (found === undefined) return undefined;
    if (isPagePost(found) && postItem === null) throw new PostRead(found);
    // An item of a post takes its own item again, known by its id, never another (#208). Its place
    // moves as the post loses an item, and is asked first only for two that share an id: nothing
    // tells those apart once their post has lost one.
    const item = isPagePost(found)
      ? (found.items.find((each) => each.id === postItem?.id && each.place === postItem.place) ??
        found.items.find((each) => each.id === postItem?.id))
      : undefined;
    // An item gone from the post: the site no longer shows it, which is no failure of the read.
    if (postItem !== null && item === undefined) {
      throw new PageError(PageFailure.VideoUnavailable, 'The item is no longer in the post.');
    }
    if (item !== undefined && 'failure' in item) {
      throw new PageError(item.failure, 'The item cannot be taken.');
    }
    // Before the choice, which can refuse the page.
    keepTitle(found.title);
    const media = item?.media ?? (found as PageMedia);
    const offered: OfferedMedia = {
      formats: media.formats,
      nameOf: (ext) => {
        if (postItem !== null && isPagePost(found)) {
          return itemFileName(found.title, postItem.place, found.items.length, ext);
        }
        const title = found.title?.trim();
        const stem = title === undefined || title === '' ? UNTITLED : title;
        return sanitizeFileName(`${stem}.${ext}`);
      },
    };
    this.#offeredBy.set(record, offered);
    return this.#choose(record, offered);
  }

  #choose(record: DownloadRecord, { formats, nameOf }: OfferedMedia): VideoSource {
    const joins = joinsOf(record);
    let chosen: ChosenMedia;
    try {
      chosen = chooseMedia(formats, record.named ? containerOf(record) : undefined, {
        joins,
      });
    } catch (error) {
      // Nothing beside the pair Scia did not join: that is what the row is to say. Not of a named
      // download, whose own container may be what leaves the others out.
      const isAlone =
        !record.named &&
        error instanceof PageError &&
        error.failure === PageFailure.FormatUnsupported &&
        joins.length < JOINS.length;
      if (isAlone) throw new PageError(PageFailure.NotJoined, error.message, { cause: error });
      throw error;
    }
    const source = videoSourceOf(chosen);
    record.video = { media: chosen.info, source };
    record.fromPage = true;
    // What the site calls the video is a title, not a path: a slash in it is a character.
    if (!record.named) record.fileName = nameOf(chosen.info.ext);
    this.#changed();
    return source;
  }

  // Where the bytes are: at the link itself, or — for a link a connected service takes — at
  // the direct link the service gives for it. The service is asked once: its link is kept, and
  // used again after a pause or a restart, until it expires (#runFile). The link that was added
  // stays what the download is known by; the one the service gave is never shown and never logged.
  async #address(record: DownloadRecord, signal: AbortSignal): Promise<string> {
    const { resolver } = this.#deps;
    if (resolver === undefined) return record.url;
    if (record.unlockedUrl !== null) return record.unlockedUrl;
    // A link that was a service's stays that service's: it is never fetched as it stands.
    // A protector's or a shortener's link is no file host's: a service that says nothing is not
    // waited for (#823).
    const isOpener = bundleKindOf(record.url) === BundleKind.Opener;
    const service =
      record.via ?? (isOpener ? undefined : await resolver.serviceFor(record.url, signal));
    if (service === undefined) return record.url;
    record.via = service;
    this.#unlocking.add(record);
    this.#changed();
    let unlocked: UnlockedLink;
    try {
      unlocked = await resolver.unlock(service, record.url, signal);
      record.unlockedUrl = unlocked.url;
    } finally {
      this.#unlocking.delete(record);
      this.#changed();
    }
    this.#answered(serviceKey(service));
    // The host of the direct link names the file when it does (#adopt); the service's name
    // is the one to fall back on, and is a name from a host like any other.
    const named = unlocked.fileName === undefined ? undefined : fileNameFromHost(unlocked.fileName);
    if (!record.named && !record.nameKept && named !== undefined) record.fileName = named;
    return unlocked.url;
  }

  // What the host says of the file, into the record: its name the first time, its size, whether
  // a pause keeps the bytes. A file that changed since the last attempt starts again.
  #adopt(record: DownloadRecord, remote: RemoteFile): void {
    if (!record.named) {
      // A page's video is named after what its site calls it, not after its server's file.
      const given = record.nameKept ? record.fileName : (remote.fileName ?? record.fileName);
      const wanted =
        record.video === null
          ? withExtensionOf(given, remote.contentType ?? null)
          : record.fileName;
      record.fileName = this.#freeName(record, wanted);
      record.named = true;
    }
    const changed = isAnotherFile(record, remote);
    record.totalBytes = remote.totalBytes;
    record.validator = remote.validator;
    record.resumable = remote.acceptsRanges && remote.totalBytes !== null;
    if (changed || !record.resumable) {
      record.segments = [];
      record.downloadedBytes = 0;
    }
    const end = remote.totalBytes ?? 0;
    if (record.resumable && record.segments.length === 0 && end > 0) {
      // One range, cut as connections are added (download-task.ts).
      record.segments = [{ start: 0, end, downloaded: 0 }];
    }
  }

  // A folder of files to come: a folder of that name is shared, a file of it is not, on the disk or
  // still on its way there (#794).
  #freeFolder(directory: string, wanted: string): string {
    const coming = new Set(
      this.#records
        .filter(
          (other) =>
            other.named &&
            other.status !== DownloadStatus.Completed &&
            other.directory === directory,
        )
        .map((other) => other.fileName.toLowerCase()),
    );
    return uniqueFolderName(
      wanted,
      (candidate) => coming.has(candidate.toLowerCase()) || isFileThere(join(directory, candidate)),
    );
  }

  // The folders under this one that files still on their way go to, made or not.
  #foldersComing(directory: string): string[] {
    return this.#records
      .filter((other) => other.status !== DownloadStatus.Completed)
      .map((other) => relative(directory, other.directory).split(sep, 1).join('').toLowerCase());
  }

  // Free in the folder and among the downloads still on their way there.
  #freeName(record: DownloadRecord, wanted: string): string {
    const reserved = new Set([
      ...this.#records
        .filter((other) => other !== record && other.named && other.directory === record.directory)
        .map((other) => other.fileName.toLowerCase()),
      ...this.#foldersComing(record.directory),
    ]);
    const used = {
      inList: reserved,
      onDisk: (name: string) => existsSync(join(record.directory, name)),
    };
    // Made safe again: a list saved by an earlier Scia holds names too long for the disk (#780).
    return uniqueFileName(sanitizeFileName(wanted), (candidate) =>
      isNameTaken(candidate, used, WORKING_SUFFIXES),
    );
  }

  async #finish(record: DownloadRecord): Promise<void> {
    const part = partPathOf(record);
    const mark: { left: boolean; refusal?: unknown } = { left: false };
    try {
      await whenFree(async () => {
        // Marked while it is still the part file, so that the file never stands under its name
        // without its mark; and before the name is looked at, so that nothing waits between "is it
        // free?" and the rename, which would write over a file. What holds the file may refuse its
        // mark too, and someone may take the name meanwhile: both are looked at again at each try.
        if (!mark.left) {
          await this.#markDownloaded(part).then(
            () => {
              mark.left = true;
            },
            (error: unknown) => {
              mark.refusal = error;
            },
          );
        }
        const name = existsSync(join(record.directory, record.fileName))
          ? this.#freeName(record, record.fileName)
          : record.fileName;
        await rename(part, join(record.directory, name));
        record.fileName = name;
      }, sleep);
    } catch (error) {
      throw new DiskError('The finished file could not be put in place.', { cause: error });
    }
    // A disk without streams (FAT, some shares) refuses the mark: the file is whole all the same.
    record.unmarked = !mark.left;
    if (record.unmarked) {
      this.#deps.logger.warn('mark_refused', {
        id: record.id,
        error: describeFailure(mark.refusal),
      });
    }
    // A checkpoint in the wait counted the pieces of a stream or a pair, not the file made of them.
    if (record.totalBytes !== null) record.downloadedBytes = record.totalBytes;
    this.#forgetSource(record);
    record.status = DownloadStatus.Completed;
    record.completedAt = new Date(this.#now()).toISOString();
  }

  // A part file that cannot be made sparse is downloaded into as it is, dense: slower to start
  // on NTFS, whole all the same (docs/adr/0026). The log says so.
  #sparseFor(record: DownloadRecord): MarkSparse {
    return async (path, signal) => {
      try {
        await this.#markSparse(path, signal);
      } catch (error) {
        if (signal.aborted) return;
        this.#deps.logger.warn('part_file_not_sparse', {
          id: record.id,
          error: describeFailure(error),
        });
      }
    };
  }
}
