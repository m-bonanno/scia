import {
  DownloadFailure,
  DownloadStatus,
  DownloadWork,
  FileKind,
  ServiceFailure,
  UnlockFailure,
  IMAGE_CONTAINERS,
  VIDEO_CONTAINERS,
  WaitCause,
} from '@scia/core';
import { z } from 'zod';
import { MAX_URLS_PER_REQUEST } from './batches.ts';
import { codeConnectFailedSchema, IntegrationCodeFailure, IntegrationId } from './integrations.ts';
import { bundleSchema } from './bundles.ts';
import { groupSchema } from './groups.ts';
import { httpUrl, magnetUri } from './links.ts';
import { magnetSchema } from './magnets.ts';
import { WindowClose } from './bridge.ts';
import { Font } from './font.ts';
import { Theme } from './theme.ts';

export { inBatches, MAX_URLS_PER_REQUEST } from './batches.ts';
export { API_PREFIX, DEFAULT_API_PORT } from './endpoint.ts';
export * from './bundles.ts';
export * from './groups.ts';
export * from './integrations.ts';
export * from './link-sites.ts';
export * from './magnets.ts';
export * from './sessions.ts';
export * from './site-sessions.ts';

export const ApiErrorCode = {
  Unauthorized: 'UNAUTHORIZED',
  Forbidden: 'FORBIDDEN',
  NotFound: 'NOT_FOUND',
  InvalidRequest: 'INVALID_REQUEST',
  Conflict: 'CONFLICT',
  InternalError: 'INTERNAL_ERROR',
  // A service refused the key it was given, or did not answer.
  ...ServiceFailure,
  // The system would not keep the key of a service: nothing was connected.
  KeyNotKept: IntegrationCodeFailure.KeyNotKept,
  // Asked of the connected service while none is connected.
  ServiceNeeded: UnlockFailure.NeedsService,
  // The service fetches magnets for an account that pays only.
  NotPremium: UnlockFailure.NotPremium,
  // The service does not save this link on the account.
  LinkRefused: UnlockFailure.LinkRefused,
  // A file given as a .torrent that is none, and one past the most bytes of one.
  NotATorrent: 'NOT_A_TORRENT',
  TorrentTooLarge: 'TORRENT_TOO_LARGE',
} as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

export const errorEnvelopeSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorEnvelope = z.infer<typeof errorEnvelopeSchema>;

const byteCount = z.number().int().nonnegative();

export const segmentSchema = z.object({ start: byteCount, end: byteCount, downloaded: byteCount });

// The container of a video, or of the image of a post (#451), and its lines of picture, when the
// site says them.
export const mediaSchema = z.object({
  // It ends the name of the file.
  ext: z.enum([...VIDEO_CONTAINERS, ...IMAGE_CONTAINERS]),
  height: z.number().int().positive().nullable(),
});

const milliseconds = z.number().int().nonnegative();

// The pieces of a stream on a line of time, in milliseconds.
export const timelineSchema = z.object({
  totalMs: milliseconds,
  segments: z.array(z.object({ start: milliseconds, end: milliseconds, downloaded: milliseconds })),
});

export const downloadSchema = z.object({
  id: z.string(),
  url: z.string(),
  fileName: z.string(),
  // What the site of a video's page calls the video, read while the row was ready (#285) or with
  // the page (#205), or what the connected service calls the file of a file host's link that waits
  // for its Start (#805): what the row shows until the file is named. One line of text, never markup;
  // null when it was not read, or once the file's name says it.
  title: z.string().nullable(),
  directory: z.string(),
  kind: z.enum(FileKind),
  status: z.enum(DownloadStatus),
  // Null while the host has not said, or never says, how big the file is.
  totalBytes: byteCount.nullable(),
  downloadedBytes: byteCount,
  bytesPerSecond: byteCount,
  // The speed the time left rests on: a moving average over about 12 s, not the one shown beside it.
  smoothedBytesPerSecond: byteCount,
  // The time left, in seconds: null before the warm-up, while paused, or when the size is not known.
  etaSeconds: z.number().nonnegative().nullable(),
  // True when nothing has arrived for a whole smoothing window: the row says "Stalled", not a number. Only while downloading.
  stalled: z.boolean(),
  // False when a pause means starting again from the first byte.
  resumable: z.boolean(),
  segments: z.array(segmentSchema),
  failure: z.enum(DownloadFailure).nullable(),
  // The host's answer behind an HTTP_STATUS failure.
  failureStatus: z.number().int().nullable(),
  // How many times it has failed since the engine started: a list tells a second failure from the
  // first also when none in between showed it tried again (#55).
  failures: z.number().int().nonnegative(),
  // Whom a queued download waits for, that does not answer: it starts by itself once it does (#724).
  // Null for one that waits for its turn alone, and in any other status.
  waiting: z.enum(WaitCause).nullable(),
  // What Scia is at while no byte comes (#817); null while bytes do, or are waited for, and in any
  // status but Downloading.
  work: z.enum(DownloadWork).nullable(),
  // The service the link goes through, or went through: it was not fetched as it stands.
  via: z.enum(IntegrationId).nullable(),
  // The video of a page, as the site offers it: the link was a page, and this is what is
  // fetched instead. Null for a link that is fetched as it stands.
  media: mediaSchema.nullable(),
  // A video fetched as the pieces of a stream: how long it lasts and how far it is, in
  // milliseconds, each piece a segment of that line — its size in bytes is not known before.
  timeline: timelineSchema.nullable(),
  // The id of its group (#214): the files its link opened into, or that one press of "Download all"
  // sent from a page (#940); null for a download added alone.
  group: z.string().nullable(),
  // The magnet of the service's account it is a file of, by the service's id (#592).
  accountMagnet: z.number().int().positive().nullable(),
  // A ready link that opens into its files once started: a file host's folder (docs/adr/0025).
  folder: z.boolean(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  // The disk refused the mark Windows keeps for what came from the network (docs/adr/0003): Windows
  // will not warn about the file (#34).
  unmarked: z.boolean(),
  // Its own limit, in bytes per second, under the one for all downloads (#42); null for none.
  speedLimitBytesPerSecond: byteCount.nullable(),
});
export type Download = z.infer<typeof downloadSchema>;

// The folder main chose with the person for what is added next (#757): the page sends its id, and
// never learns where it is.
export const chosenFolderSchema = z.object({ id: z.string().min(1) });
export type ChosenFolder = z.infer<typeof chosenFolderSchema>;

// A link that opens into several files is not added as a download: it is a bundle of the snapshot
// (#181), and the answer lists the downloads alone.
export const addDownloadsSchema = z.object({
  urls: z.array(httpUrl).min(1).max(MAX_URLS_PER_REQUEST),
  // The page the links were on: some hosts serve a file only to who comes from their page.
  referrer: httpUrl.optional(),
  // A `ChosenFolder`'s id; the folder of the settings when there is none.
  folder: z.string().optional(),
  // False to add them ready, for the person to start.
  start: z.boolean().optional(),
  // The folder of the page they were on, made inside the other one, and one group (#940). The name is
  // any text, never a path: the engine makes it safe. The requests of one press carry one `press`.
  pageFolder: z.object({ name: z.string(), press: z.uuid() }).optional(),
});
export type AddDownloads = z.infer<typeof addDownloadsSchema>;
export type PageFolder = NonNullable<AddDownloads['pageFolder']>;

// A download the browser has begun, of the size its host told the browser (#207). Scia takes it only
// when the host gives Scia the same file: one behind a login stays the browser's. A route of its
// own: a Scia that does not know it refuses, and the browser keeps its download.
export const takeDownloadSchema = z.object({
  url: httpUrl,
  referrer: httpUrl.optional(),
  totalBytes: z.number().int().positive(),
  // The name the browser was about to save it under: a page may name its file, and the host does
  // not say it again (#756). None from an extension of before.
  fileName: z.string().optional(),
});
export type TakeDownload = z.infer<typeof takeDownloadSchema>;

// Rows of any kind — downloads, magnets, links waiting for a choice — acted on in one request
// (#214, #411). No upper bound: the selection acts on the whole list, which has none, and a bound
// would split one request into several.
export const rowIdsSchema = z.object({ ids: z.array(z.string().min(1)).min(1) });
export type RowIds = z.infer<typeof rowIdsSchema>;

// How many of the listed rows were acted on: one that moved on, or left, is passed over.
export const rowsActedSchema = z.object({ count: z.number().int().nonnegative() });
export type RowsActed = z.infer<typeof rowsActedSchema>;

// And how many of those that left were unfinished, their bytes thrown away.
export const downloadsRemovedSchema = rowsActedSchema.extend({
  unfinished: z.number().int().nonnegative(),
});
export type DownloadsRemoved = z.infer<typeof downloadsRemovedSchema>;

// How many queued downloads started at once, and which running ones went back to the queue's head
// to make room for them (#492).
export const startedNowSchema = rowsActedSchema.extend({
  sentBack: z.array(z.string().min(1)),
});
export type StartedNow = z.infer<typeof startedNowSchema>;

// What main may send to the system's trash for listed downloads (#491): the finished files, each
// with its row, and the group folders that hold nothing but the subfolders Scia made for them.
// Main checks each on disk.
export const trashPlanSchema = z.object({
  files: z.array(z.object({ id: z.string().min(1), path: z.string().min(1) })),
  folders: z.array(z.object({ path: z.string().min(1), subfolders: z.array(z.string().min(1)) })),
});
export type TrashPlan = z.infer<typeof trashPlanSchema>;

// Magnets for the connected service to fetch (#137).
export const addMagnetsSchema = z.object({
  magnets: z.array(magnetUri).min(1).max(MAX_URLS_PER_REQUEST),
  folder: z.string().optional(),
});
export type AddMagnets = z.infer<typeof addMagnetsSchema>;

// The links main read on the clipboard (docs/adr/0012-links-taken-from-the-clipboard.md). The
// engine keeps those that are files or videos it knows, and adds them ready, not started.
export const offerLinksSchema = z.object({
  urls: z.array(httpUrl).min(1).max(MAX_URLS_PER_REQUEST),
});
export type OfferLinks = z.infer<typeof offerLinksSchema>;

export const snapshotSchema = z.object({
  downloads: z.array(downloadSchema),
  // The magnets the service is fetching, or could not (#137).
  magnets: z.array(magnetSchema),
  // The links that open into several files, until the person starts the ones they chose (#181).
  bundles: z.array(bundleSchema),
  // One for each group with a file in the list, named after its folder (#214). No path: main asks
  // the engine for a group's folder.
  groups: z.array(groupSchema),
  // Everything was paused at once (#648): what is added waits, Paused, until everything is resumed.
  paused: z.boolean(),
  // Whether main reads the clipboard: main follows the engine's events, and hears the switch
  // there the moment it changes, whoever changed it.
  watchClipboard: z.boolean(),
  // What closing the window does: main hears it here too, before the window is closed (#740).
  windowClose: z.enum(WindowClose),
  // The services Scia holds a key for: main and the page hear one connected while Settings is
  // closed — a code confirmed after it closed (#146) — the moment it is.
  connectedServices: z.array(z.enum(IntegrationId)),
  // The last confirmed code whose key connected nothing, while the engine runs (#146).
  codeConnectFailed: codeConnectFailedSchema.nullable(),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

// What GET /downloads answers: the list, and whether everything is paused, of one moment.
export const downloadListSchema = z.object({
  data: snapshotSchema.shape.downloads,
  paused: snapshotSchema.shape.paused,
});
export type DownloadList = z.infer<typeof downloadListSchema>;

// The event the engine sends on GET /events, its data a Snapshot.
export const SNAPSHOT_EVENT = 'snapshot';
// How long the engine lets GET /events stay silent: with nothing to send it writes a comment,
// which a reader of events passes over. Whoever listens tells an engine with nothing to say
// from one that has stopped talking — and a client that ends an answer after minutes without
// a byte, as Node's does after five, never meets one.
export const EVENTS_KEEP_ALIVE_MS = 15_000;
// Three of its signs of life missed are an engine that stopped talking.
export const EVENTS_SILENCE_LIMIT_MS = 3 * EVENTS_KEEP_ALIVE_MS;

export const SETTINGS_LIMITS = {
  maxConcurrentDownloads: { min: 1, max: 10 },
  connectionsPerDownload: { min: 1, max: 16 },
  // One read from a host — up to 64 KB — a second. It is the rate of all connections together:
  // each of them is read from more slowly than this, the more of them there are.
  speedLimitBytesPerSecond: { min: 64 * 1024 },
} as const;

// The threads the engine's Node gives the disk (`UV_THREADPOOL_SIZE`, read once, when the
// process starts): one for each write its downloads can have at once — each connection waits
// for its own — and four to spare, so that a save of `state.json` or a file of the page never
// waits behind a slow write (#182). Node gives four, and takes no more than 1024.
export const ENGINE_THREADPOOL_SIZE =
  SETTINGS_LIMITS.maxConcurrentDownloads.max * SETTINGS_LIMITS.connectionsPerDownload.max + 4;

// What the engine ends with when another program has its port: the one failed start whose remedy
// is known. A code Node never ends with by itself.
export const PORT_TAKEN_EXIT_CODE = 98;

export const settingsSchema = z.object({
  maxConcurrentDownloads: z
    .number()
    .int()
    .min(SETTINGS_LIMITS.maxConcurrentDownloads.min)
    .max(SETTINGS_LIMITS.maxConcurrentDownloads.max),
  connectionsPerDownload: z
    .number()
    .int()
    .min(SETTINGS_LIMITS.connectionsPerDownload.min)
    .max(SETTINGS_LIMITS.connectionsPerDownload.max),
  downloadDirectory: z.string().min(1),
  // For all downloads together; null for no limit.
  speedLimitBytesPerSecond: z
    .number()
    .int()
    .min(SETTINGS_LIMITS.speedLimitBytesPerSecond.min)
    .nullable(),
  // Of the interface: the engine keeps it, and writes it into the page it serves.
  theme: z.enum(Theme),
  // Its letters, kept and written into the page likewise (#723).
  font: z.enum(Font),
  // Whether an installed Scia updates itself to the betas too, not only to the stables (#82). Main
  // reads it; the page switches it.
  betaUpdates: z.boolean(),
  // Whether main takes the links copied to the clipboard (#128). Off by default.
  watchClipboard: z.boolean(),
  // What closing the window does (#740): it asks, until the person has an answer remembered.
  windowClose: z.enum(WindowClose),
});
export type Settings = z.infer<typeof settingsSchema>;

export const settingsPatchSchema = settingsSchema
  .pick({
    maxConcurrentDownloads: true,
    connectionsPerDownload: true,
    speedLimitBytesPerSecond: true,
    theme: true,
    font: true,
    betaUpdates: true,
    watchClipboard: true,
    windowClose: true,
  })
  .partial();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

// The folder new downloads go to, or one download's (#39). Main names it, on a route of its own:
// the settings the page patches have no path in them, so no type lets the page send one.
export const downloadFolderSchema = z.object({ directory: z.string().min(1) });
export type DownloadFolder = z.infer<typeof downloadFolderSchema>;

// The speed limit of one download (#42).
export const downloadLimitSchema = settingsSchema.pick({ speedLimitBytesPerSecond: true });

// What the person copies into the browser extension to pair it with this app.
export const pairingSchema = z.object({ token: z.string(), port: z.number().int() });
export type Pairing = z.infer<typeof pairingSchema>;

export const healthSchema = z.object({ name: z.literal('scia'), version: z.string() });
export type Health = z.infer<typeof healthSchema>;
