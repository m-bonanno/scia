import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BundleFailure,
  BundleStatus,
  DownloadFailure,
  DownloadStatus,
  MagnetFailure,
  MagnetStatus,
  whenFree,
  TITLE_MOST_CHARS,
} from '@scia/core';
import {
  IntegrationId,
  mediaSchema,
  segmentSchema,
  settingsSchema,
  timelineSchema,
} from '@scia/contracts';
import { DEFAULT_FONT } from '@scia/contracts/font';
import { DEFAULT_THEME } from '@scia/contracts/theme';
import { WindowClose } from '@scia/contracts/bridge';
import { z } from 'zod';
import { visitorCookieSchema } from './cookies.ts';
import { requestBytesOf } from './media-choice.ts';

// A key a state written before it lacks: `.default` gives none without asking the transform.
const requestBytes = z.unknown().transform(requestBytesOf).default(null);
const streamQueries = z
  .object({ pieces: z.string(), key: z.string() })
  .nullable()
  .catch(null)
  .default(null);
// None in a state written before (#882), nor where one cannot be read: the host then refuses the
// video, and its page is read again.
const cookies = z.array(visitorCookieSchema).catch([]).default([]);

export const recordSchema = z.object({
  id: z.string(),
  url: z.string(),
  referrer: z.string().nullable(),
  directory: z.string(),
  fileName: z.string(),
  // What the site calls the video of a page, read while it was ready (#285) or with it. A state
  // written before titles were read has none, and so has one that holds no title a row shows.
  title: z.string().min(1).max(TITLE_MOST_CHARS).nullable().catch(null),
  // The name is final and its part file reserved: the host was asked, the folder checked.
  named: z.boolean(),
  status: z.enum(DownloadStatus),
  totalBytes: z.number().nullable(),
  resumable: z.boolean(),
  validator: z.string().nullable(),
  segments: z.array(segmentSchema),
  downloadedBytes: z.number(),
  // One of a later version, which this one cannot say, is none: the list stays (#642).
  failure: z.enum(DownloadFailure).nullable().catch(null),
  failureStatus: z.number().nullable(),
  // The service the link goes through, and the direct link it gave: asked for once, used again
  // after a pause or a restart. A state written before services existed has neither.
  via: z.enum(IntegrationId).nullable().catch(null),
  unlockedUrl: z.string().nullable().catch(null),
  // The video a page plays, when the link was a page: what the row says of it (`media`), and the
  // address, the headers and the visitor's cookies its site gave (`source`) — used again after a
  // pause or a restart, cleared after a failure so that the page is read again, and at the
  // end: a visitor's cookie may last for years, and a row stay for good. One value, read whole or
  // not at all: a video whose `media` were dropped and whose address stayed would be fetched as a
  // page (#101). A state written before pages were read has none.
  video: z
    .object({
      media: mediaSchema,
      source: z
        .object({
          url: z.string(),
          headers: z.record(z.string(), z.string()),
          cookies,
          // One file, the playlist of an HLS stream, or a picture whose sound is offered apart
          // (docs/adr/0021). A state written before streams has files.
          kind: z.enum(['file', 'hls', 'pair']).catch('file'),
          // The most bytes one request of it asks (#421, docs/adr/0030): none in a state written
          // before, and none where what is kept is no size, never a reason to drop the video.
          requestBytes,
          // What a stream's pieces and key are asked with (#872): none in a state written before.
          streamQueries,
          videoSeconds: z.number().nullable().catch(null).default(null),
          // Which of its page's versions a stream is (#899): none in a state written before.
          formatId: z.string().nullable().catch(null).default(null),
          // The sound of a pair, or of a stream that gives it in a playlist of its own (#877); none
          // for the others. A state written before pairs has none.
          sound: z
            .object({
              url: z.string(),
              headers: z.record(z.string(), z.string()),
              cookies,
              requestBytes,
              streamQueries,
              formatId: z.string().nullable().catch(null).default(null),
            })
            .nullable()
            .default(null),
        })
        // Without its sound, or with one that cannot be read, a picture would be fetched alone: the
        // page is read again.
        .refine(({ kind, sound }) => kind === 'hls' || (kind === 'pair') === (sound !== null))
        .nullable(),
    })
    .nullable()
    .catch(null),
  // The download is the video of a page: a mark of its own, kept when its `video` is refused at
  // load — a container a later version no longer takes — so that the page is read again for it,
  // never fetched into its file as a page.
  fromPage: z.boolean().catch(false),
  // Scia refused to join into an mp4 the picture and sound its page offered apart (#241): no
  // reading of the page after it chooses such a pair. A state written before has none.
  joinRefused: z.boolean().catch(false),
  // The same of a webm (#239): the page may still offer a pair that is joined into an mp4.
  webmJoinRefused: z.boolean().catch(false),
  // The same of a picture and a sound in a playlist each (#877).
  streamJoinRefused: z.boolean().catch(false),
  // How far a stream's pieces are, kept for the row while it does not run. The pieces on disk are
  // the truth: what is there is not asked for again.
  timeline: timelineSchema.nullable().catch(null),
  // Its name came with it — a file of a magnet (#137), one the browser named (#756) — and goes
  // before the one its link's host gives.
  nameKept: z.boolean().catch(false),
  // Its group (#214, #940). A state written before groups has none.
  group: z.string().nullable().catch(null),
  // The service's id of the magnet it is a file of (#592). A state written before has none.
  accountMagnet: z.number().int().positive().nullable().catch(null).default(null),
  // Which item of a post of several it is (#208): its id and its place in the post, whose link it
  // shares. Read again, the post gives back that item, never another. None in a state written
  // before posts, nor for any other download.
  postItem: z
    .object({ id: z.string(), place: z.number().int().positive() })
    .nullable()
    .catch(null)
    .default(null),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  // The disk refused the mark of its finished file (#34). A state written before does not say.
  unmarked: z.boolean().catch(false),
  // Its own speed limit (#42). A state written before has none.
  speedLimitBytesPerSecond: settingsSchema.shape.speedLimitBytesPerSecond.catch(null),
});
export type DownloadRecord = z.infer<typeof recordSchema>;

// A magnet the service is fetching, or could not (#137). Its files are downloads once it is
// ready; until then this is all Scia knows of it.
export const magnetRecordSchema = z.object({
  id: z.string(),
  // None for a magnet taken from the service's account (#138): the service has it, Scia never
  // sends it.
  magnet: z.string().nullable(),
  // The hash of the .torrent file it was added by (#597), whose bytes `TorrentFiles` keeps by it:
  // it names a file on the disk, so nothing but a hash is taken. None in a state written before.
  torrent: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable()
    .catch(null)
    .default(null),
  name: z.string(),
  // The service's id of it, once the service took it.
  serviceId: z.number().int().positive().nullable(),
  status: z.enum(MagnetStatus),
  totalBytes: z.number().nullable(),
  downloadedBytes: z.number(),
  // As a download's.
  failure: z.enum(MagnetFailure).nullable().catch(null),
  // The folder downloads went to when it was pasted: its files go there.
  directory: z.string(),
  createdAt: z.string(),
});
export type MagnetRecord = z.infer<typeof magnetRecordSchema>;

// A link that opens into several files (#181; docs/adr/0025), until the person starts the files
// they chose: then those are downloads, and it leaves the list.
// A file the service listed: its link to it — unlocked as a hoster's is, and in no answer of the API
// and no log until the file is a download — the name it will have, made safe (none: the service
// gave none, and its host names it), and its size.
const bundleFileSchema = z.object({
  link: z.string(),
  name: z.string().nullable(),
  size: z.number(),
});
export type BundleFile = z.infer<typeof bundleFileSchema>;

export const bundleRecordSchema = z.object({
  id: z.string(),
  // The link that was added: asked of the service again while it is being opened, and fetched as
  // it stands, from the page it was added from, when a protector's or a shortener's gives nothing.
  url: z.string(),
  referrer: z.string().nullable(),
  // The folder its files go into, named after the link.
  name: z.string(),
  status: z.enum(BundleStatus),
  // As a download's.
  failure: z.enum(BundleFailure).nullable().catch(null),
  // What the service listed, in its order.
  files: z.array(bundleFileSchema),
  // The files the service could say nothing of, and those past the most listed.
  unavailable: z.number(),
  leftOut: z.number(),
  // The folder downloads went to when it was added: its files go there.
  directory: z.string(),
  createdAt: z.string(),
});
export type BundleRecord = z.infer<typeof bundleRecordSchema>;

// The files one link opened into (#214), or one press sent from a page (#940). Its folder is kept because a magnet's files can sit in
// sub-folders of it, so no download's `directory` is the group's.
export const groupRecordSchema = z.object({
  id: z.string(),
  name: z.string(),
  directory: z.string(),
});
export type GroupRecord = z.infer<typeof groupRecordSchema>;

export const DEFAULT_SETTINGS = {
  maxConcurrentDownloads: 3,
  connectionsPerDownload: 8,
  speedLimitBytesPerSecond: null,
  theme: DEFAULT_THEME,
  font: DEFAULT_FONT,
  // The stables only: the betas are for whoever turns them on (the owner, #82).
  betaUpdates: false,
  watchClipboard: false,
  windowClose: WindowClose.Ask,
} as const;

// A setting added after a state was written is read with its default, and so is one whose
// stored value the bounds of today refuse: the file loads with its downloads, it is not set
// aside as unreadable for one setting.
const storedSettingsSchema = settingsSchema.extend({
  maxConcurrentDownloads: settingsSchema.shape.maxConcurrentDownloads.catch(
    DEFAULT_SETTINGS.maxConcurrentDownloads,
  ),
  connectionsPerDownload: settingsSchema.shape.connectionsPerDownload.catch(
    DEFAULT_SETTINGS.connectionsPerDownload,
  ),
  speedLimitBytesPerSecond: settingsSchema.shape.speedLimitBytesPerSecond.catch(
    DEFAULT_SETTINGS.speedLimitBytesPerSecond,
  ),
  theme: settingsSchema.shape.theme.catch(DEFAULT_SETTINGS.theme),
  font: settingsSchema.shape.font.catch(DEFAULT_SETTINGS.font),
  betaUpdates: settingsSchema.shape.betaUpdates.catch(DEFAULT_SETTINGS.betaUpdates),
  watchClipboard: settingsSchema.shape.watchClipboard.catch(DEFAULT_SETTINGS.watchClipboard),
  windowClose: settingsSchema.shape.windowClose.catch(DEFAULT_SETTINGS.windowClose),
});

export const stateSchema = z.object({
  version: z.literal(1),
  settings: storedSettingsSchema,
  downloads: z.array(recordSchema),
  // A state written before magnets has none; one a later version cannot read loses its magnets,
  // never its downloads.
  magnets: z.array(magnetRecordSchema).catch([]),
  // Likewise of the links that open into several files (#181).
  bundles: z.array(bundleRecordSchema).catch([]),
  // Likewise of the groups of files (#214): one a later version cannot read loses its groups,
  // never its downloads.
  groups: z.array(groupRecordSchema).catch([]),
  // Everything paused at once (#648). A state written before it has none.
  paused: z.boolean().catch(false),
});
export type PersistedState = z.infer<typeof stateSchema>;

export interface StateStore {
  // Undefined on a first start.
  load(): Promise<PersistedState | undefined>;
  // Settles once a write that carries the state has landed or failed. The state is read when that
  // write starts: whatever changed in it by then is written too.
  save(state: PersistedState): Promise<void>;
}

export class JsonStateStore implements StateStore {
  readonly #path: string;
  #saving: Promise<void> = Promise.resolve();
  // The write that every save since the last one started waits for, and the latest such save.
  #next: Promise<void> | undefined;
  #latest: PersistedState | undefined;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<PersistedState | undefined> {
    let text: string;
    try {
      text = await readFile(this.#path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    try {
      return stateSchema.parse(JSON.parse(text));
    } catch {
      // Kept beside the new one: a state nobody can read is still evidence.
      await rename(this.#path, `${this.#path}.unreadable`);
      return undefined;
    }
  }

  // One write at a time, each a whole file renamed into place: a crash leaves the old state or
  // the new one, never half of either. The saves that come while a write is on its way wait for
  // one write of the latest state, made text as it starts (#63): a thousand changes at once keep
  // neither a copy of the state each nor a write each, and a file held by another program has one
  // state waiting behind it, not one for every change.
  save(state: PersistedState): Promise<void> {
    this.#latest = state;
    if (this.#next === undefined) {
      const write = () => this.#write();
      this.#saving = this.#saving.then(write, write);
      this.#next = this.#saving;
    }
    return this.#next;
  }

  async #write(): Promise<void> {
    const state = this.#latest;
    // A save from here on waits for the write after this one, even if this one fails.
    this.#next = undefined;
    this.#latest = undefined;
    const text = JSON.stringify(state);
    await mkdir(dirname(this.#path), { recursive: true });
    const temporary = `${this.#path}.tmp`;
    // On the disk before it takes the name: a power cut after a rename of bytes never synced leaves
    // an empty state, set aside as unreadable, and the list empty (#347).
    const file = await open(temporary, 'w');
    try {
      await file.writeFile(text);
      await file.datasync();
    } finally {
      await file.close();
    }
    await whenFree(() => rename(temporary, this.#path), sleep);
  }
}
