import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  AUDIO_CONTAINERS,
  type AudioContainer,
  PageFailure,
  titleOfVideo,
  VIDEO_CONTAINERS,
} from '@scia/core';
import { mediaSchema, type SessionCookie } from '@scia/contracts';
import { z } from 'zod';
import { visitorCookiesOf } from './cookies.ts';
import { describeFailure, type Logger } from './logger.ts';
import {
  oneFileOf,
  PageError,
  type PageFormat,
  requestBytesOf,
  type StreamQueries,
} from './media-choice.ts';
import type { PageMedia, PagePost, PageReader, PostItem } from './page-reader.ts';
import { isPostReader, isPostSite, isVideoPost } from './post-sites.ts';
import { windowsProgram } from './windows-program.ts';

// What yt-dlp is always told (docs/adr/0009). It reads one page and prints what it found; it
// downloads nothing — the engine does. It never guesses a site it has no reader of its own for
// (the generic one is left out), never works around a geographic restriction, never reads a
// cookie from a browser's store, and never reads a configuration or writes a cache of its own on
// this computer (CLAUDE.md, "Respect the hosts"). The one cookie it reads is of the session it is
// handed for a read, if any (docs/adr/0034).
const ALWAYS = [
  '--no-playlist',
  '--ignore-config',
  '--no-cache-dir',
  '--no-cookies-from-browser',
  '--xff',
  'never',
  '--use-extractors',
  'default,-generic',
  '--socket-timeout',
  '30',
  // No plugin from beside the program or from the person's folders: nothing but yt-dlp itself.
  '--no-plugin-dirs',
] as const;

// A read prints the page's whole description, as one JSON object.
const READ = ['--dump-single-json'] as const;
// Beside it, for a page that is no post: a list is refused, so no more of it is read than what says
// it is one. yt-dlp would ask its site for every video first, a channel's thousand too (#652).
const START_OF_A_LIST = ['--flat-playlist', '--playlist-items', '1'] as const;
// A ready row's title (#285) is printed alone: as JSON — every character past ASCII escaped, so
// that no code page of the system changes it — on a line of its own, one for each video of a list.
// Two of them say that the page is a list, so no more of it is asked for (#659).
const TITLE = ['--print', '%(title)j', '--flat-playlist', '--playlist-items', '1:2'] as const;
// A post of a site whose post may be a picture (#451, `post-sites.ts`), and only such a post: told
// to give a post with no format, as it gives its picture, and its title read with what names it.
// Told to every site, the option would turn a refusal into a warning, which is not read.
const NO_FORMAT_GIVEN = '--ignore-no-formats-error';
// A post of several items prints a line for each, then one of its own, last (#208).
const POST_NAMING = '%(.{title,description,channel,extractor_key,_type})j';
const POST_TITLE = [
  '--print',
  POST_NAMING,
  '--print',
  `playlist:${POST_NAMING}`,
  '--flat-playlist',
  NO_FORMAT_GIVEN,
] as const;

// A page's description can be long — a format per quality and per host — but not this long.
const MOST_OUTPUT_BYTES = 32 * 1024 * 1024;
// A title is a line: what runs on past this is no title.
const MOST_TITLE_BYTES = 64 * 1024;
// What is kept of the error stream: its end, where yt-dlp says why it stopped.
const MOST_ERROR_BYTES = 64 * 1024;

// What a site says of a format is checked where it enters, against what the contract takes: a
// height that is no count of lines is no height, and a container that is no short word is no
// format Scia names a file after.
const height = z
  .unknown()
  .transform((value) => mediaSchema.shape.height.safeParse(value).data ?? null);
const bitrate = z
  .unknown()
  .transform((value) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
  );
const formatSchema = z.object({
  url: z.string(),
  protocol: z.string().optional(),
  // However the site spells it: `MP4` is an mp4.
  ext: z.string().toLowerCase().optional(),
  vcodec: z.string().nullable().optional(),
  acodec: z.string().nullable().optional(),
  height: height.optional(),
  has_drm: z.unknown().optional(),
  http_headers: z.record(z.string(), z.string()).optional(),
  // What is no cookie is none, and never a reason to refuse the format.
  cookies: z.unknown().transform(visitorCookiesOf).optional(),
  // Of a sound offered apart (docs/adr/0021): its bitrate in kbit/s, and how much the site
  // prefers its language.
  abr: bitrate.optional(),
  tbr: bitrate.optional(),
  language_preference: z
    .unknown()
    .transform((value) => (Number.isSafeInteger(value) ? (value as number) : null))
    .optional(),
  // The size yt-dlp asks each request of the format in (#421): what is no size is none, and never
  // a reason to refuse the format.
  downloader_options: z
    .object({ http_chunk_size: z.unknown().transform(requestBytesOf) })
    .partial()
    .optional()
    .catch(undefined),
  extra_param_to_segment_url: z.string().optional().catch(undefined),
  extra_param_to_key_url: z.string().optional().catch(undefined),
  format_id: z.string().optional().catch(undefined),
  manifest_url: z.string().optional().catch(undefined),
});
// What else a post says (#451): the reader that read it, its caption, its user, and its picture in
// every size as thumbnails, smallest first. What is no text is none.
const text = z.string().optional().catch(undefined);
const namingSchema = z.object({
  title: text,
  description: text,
  channel: text,
  extractor_key: text,
  _type: text,
});
const infoSchema = formatSchema.partial({ url: true }).extend({
  ...namingSchema.shape,
  // Of an item of a post of several (#208): its own id, and its place in the post.
  id: text,
  playlist_index: z.unknown().optional(),
  duration: z.number().positive().optional().catch(undefined),
  entries: z.array(z.unknown()).optional().catch(undefined),
  // An entry that is not an address is none, never a reason to refuse the post.
  thumbnails: z
    .array(z.object({ url: z.string() }).catch({ url: '' }))
    .optional()
    .catch(undefined),
  formats: z.array(formatSchema).optional(),
});
type Format = z.infer<typeof formatSchema>;

// What a client chooses for itself, or what concerns the connection and not the site: never
// taken from what a site asks for. A site's `Range` would turn the answer of a download without
// ranges into a part of it, and its `Accept-Encoding` into compressed bytes. The cookies a site's
// video is asked with are the format's own `cookies`, sent only to the addresses they are for
// (`cookies.ts`), never one written in its headers.
const NOT_THE_SITES = new Set([
  'accept-encoding',
  'connection',
  'content-length',
  'cookie',
  'host',
  'keep-alive',
  'proxy-authorization',
  'range',
  'te',
  'transfer-encoding',
  'upgrade',
]);

function headersOf(given: Readonly<Record<string, string>> | undefined): Record<string, string> {
  return Object.fromEntries(
    Object.entries(given ?? {}).filter(([name]) => !NOT_THE_SITES.has(name.toLowerCase())),
  );
}

const SOUND_CONTAINERS: ReadonlySet<string> = new Set(AUDIO_CONTAINERS);
// Among yt-dlp's formats, a container of a video only: an image is never taken from them, only
// from a post's picture (`imageOf`).
const videoContainer = z.enum(VIDEO_CONTAINERS);

// The picture of a post with no format, of a site whose post may be one (#451): the last of its
// thumbnails, which its reader lists smallest first, in a container its address's path names.
// Undefined when it gives none; a PageError when it is in a container Scia does not know.
function imageOf(info: z.infer<typeof infoSchema>): PageFormat | undefined {
  const url = info.thumbnails?.at(-1)?.url;
  if (url === undefined) return undefined;
  return oneFileOf(url, undefined, headersOf(info.http_headers));
}

type Info = z.infer<typeof infoSchema>;

// The readers whose `acodec: none` on every format is the site saying that the video has no sound
// (#875). Others write it of a picture whose sound they failed to list: Reddit's does, when the
// stream beside it does not answer.
const SAYS_SILENCE = new Set(['Instagram']);

// The video of one page, or one item of a post, as yt-dlp described it, named `title`. Undefined
// for a page that plays no video, fetched as it stands; a PageError says why it cannot be taken.
function mediaOf(
  info: Info,
  url: string,
  title: string | undefined,
  asVisitor: boolean,
): PageMedia | undefined {
  const given = info.formats ?? (info.url === undefined ? [] : [{ ...info, url: info.url }]);
  // A post with no format, of a site whose post may be a picture: its picture (#451). Never the
  // thumbnail of a page with formats, nor of another site's.
  if (given.length === 0 && isPostReader(info.extractor_key) && !isVideoPost(url)) {
    const image = imageOf(info);
    if (image !== undefined) return { title, formats: [image] };
  }
  if (given.length === 0) {
    throw new PageError(PageFailure.Unreadable, 'The reader found the page and no format.');
  }
  // Sound alone in every format — an album, an audio book: a page that plays no video, fetched as
  // it stands. Read from what yt-dlp gave, before the containers Scia lists are kept: a video in a
  // container it does not list is not a page with no video.
  if (given.every(isSoundAlone)) return undefined;
  const formats = given
    .map((format) => toFormat(format, info, asVisitor))
    .filter((format) => format !== undefined);
  if (formats.length === 0) {
    throw new PageError(PageFailure.FormatUnsupported, 'No format is in a container Scia knows.');
  }
  const isSilent =
    SAYS_SILENCE.has(info.extractor_key ?? '') && given.every(({ acodec }) => acodec === 'none');
  return { title, formats: formats.map((format) => ({ ...format, isSilent })) };
}

// A post of several items (#208), named after the post. Each item is known by its id and its
// place, and read as a post of one is; one that cannot be taken says why, and fails alone.
function postOf(info: Info, url: string, asVisitor: boolean): PagePost {
  const title = nameOf(info);
  const items = (info.entries ?? []).map((entry, at): PostItem => {
    const read = infoSchema.safeParse(entry);
    const place = read.data?.playlist_index;
    const known = {
      place: Number.isSafeInteger(place) && (place as number) > 0 ? (place as number) : at + 1,
      id: read.data?.id ?? String(at + 1),
    };
    if (!read.success) return { ...known, failure: PageFailure.Unreadable };
    try {
      const media = mediaOf(read.data, url, title, asVisitor);
      return media === undefined
        ? { ...known, failure: PageFailure.Unreadable }
        : { ...known, media };
    } catch (error) {
      if (error instanceof PageError) return { ...known, failure: error.failure };
      throw error;
    }
  });
  if (items.length === 0) {
    throw new PageError(PageFailure.Unreadable, 'The reader found the post and no item.');
  }
  return { title, items };
}

function nameOfPrinted(printed: unknown): string | undefined {
  const naming = namingSchema.safeParse(printed);
  return naming.success ? nameOf(naming.data) : undefined;
}

// What a page is called. A post of a site whose post may be a picture is named after its caption's
// first line, or its user — its reader calls every post "Video by …", a picture too (#451); any
// other page as its site calls it.
function nameOf(info: z.infer<typeof namingSchema>): string | undefined {
  if (!isPostReader(info.extractor_key)) return info.title;
  const caption = info.description
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (caption !== undefined) return caption;
  return info.channel === undefined ? info.title : `Post by ${info.channel}`;
}

// No picture: the site says so (`vcodec: none`), or names no codec of picture for a container
// of sound — yt-dlp gives archive.org's audio items as one mp3 with no codec named.
function isSoundAlone(format: Format): boolean {
  if (format.vcodec === 'none') return true;
  return (format.vcodec ?? undefined) === undefined && SOUND_CONTAINERS.has(format.ext ?? '');
}

// A container of sound, for a format that is sound alone: the sound of a picture offered apart.
function soundContainerOf(format: Format): AudioContainer | undefined {
  const ext = format.ext ?? '';
  return isSoundAlone(format) && SOUND_CONTAINERS.has(ext) ? (ext as AudioContainer) : undefined;
}

// What a stream is asked with, as yt-dlp's own downloader reads it: from the format, or said once
// for the page; a key with no query of its own takes the pieces'.
function streamQueriesOf(format: Format, info: Info): StreamQueries | null {
  const pieces = format.extra_param_to_segment_url ?? info.extra_param_to_segment_url ?? '';
  const key = format.extra_param_to_key_url ?? info.extra_param_to_key_url ?? '';
  return pieces === '' && key === '' ? null : { pieces, key: key === '' ? pieces : key };
}

function toFormat(format: Format, info: Info, asVisitor: boolean): PageFormat | undefined {
  const ext = videoContainer.safeParse(format.ext ?? 'mp4').data ?? soundContainerOf(format);
  // Not a container of a video, nor of a sound alone — a document, a program — or none at all.
  if (ext === undefined) return undefined;
  return {
    url: format.url,
    protocol: format.protocol ?? 'https',
    ext,
    vcodec: format.vcodec ?? undefined,
    acodec: format.acodec ?? undefined,
    height: format.height ?? null,
    // yt-dlp says `true`, or "maybe" when it cannot tell: either is not taken.
    hasDrm: format.has_drm !== undefined && format.has_drm !== false && format.has_drm !== null,
    headers: headersOf(format.http_headers),
    // After a read with a session they are the session's own, which name an account.
    cookies: asVisitor ? (format.cookies ?? []) : [],
    bitrate: format.abr ?? format.tbr ?? null,
    languagePreference: format.language_preference ?? null,
    requestBytes: format.downloader_options?.http_chunk_size ?? null,
    streamQueries: streamQueriesOf(format, info),
    formatId: format.format_id,
    manifest: format.manifest_url,
    videoSeconds: info.duration ?? null,
  };
}

// What yt-dlp says it failed with, read for the cause it names: its `ERROR:` lines only — its
// warnings name formats it passed over, not why it stopped. Its words are an extractor's, not a
// contract.
const NOT_A_KNOWN_SITE = /No suitable extractor found|Unsupported URL/i;
// Before the rest: "HTTP Error 503: Service Unavailable" is a site in maintenance, not a video
// that cannot be played; and Instagram's rate limit, though it names a login page, is waited out.
const BUSY = /HTTP Error (5\d\d|429)|timed out|temporarily unavailable|try again later|rate.limit/i;
// A page of a site it knows that plays no video — a book, an image, a collection — said in
// yt-dlp's own words, seen from its 2026.10.26 build: archive.org's reader, and its own when a
// site gives no format. Such a page is fetched as it stands, as before yt-dlp read pages (#89).
const NO_VIDEO = /opening play-av tag not found|No video formats found/i;
const PROTECTED = /\bDRM\b/i;
// A check that tells a program from a person (#639). Before a video that is not shown, YouTube's own
// reason beside its captcha, and before a sign-in, whose hint ends most of these. Whole words: a
// video's id stands in the line too, and may name a captcha.
const ROBOT = /not a bot|suspected as a bot|\s(?:a|the) captcha\b/i;
// Before a sign-in: a private video or account — YouTube's "Private video. Sign in if you have
// been granted access", TikTok's "You do not have permission to view this post", Instagram's "only
// available for registered users who follow this account" — is not shown by signing in alone, and
// each ends with the hint of a sign-in all the same. Nor is a video for those who pay: a channel's
// members, a site's subscribers (#631).
const UNAVAILABLE =
  /unavailable|not available|private video|do not have permission|who follow this account|has been removed|(?:members|supporter).only|available for subscribers|requires a subscription|geo.?restrict|in your country/i;
// A site that shows the page only to a signed-in person (#208), told by the hint yt-dlp's
// `raise_login_required` ends every such refusal with: for the authentication (a site read with
// cookies), or for account credentials (one that takes a password). The readers' own words differ
// site by site; the hint does not.
// Instagram's words for a post it keeps from some people, such as those under an age, come with no
// hint of a sign-in: signed in, a person it may be shown to sees it.
const SIGN_IN = /for the authentication|account credentials|seen by certain audiences/i;

function refusalOf(stderr: string): PageError | undefined {
  const refusal = causeOf(stderr);
  // The hint of a sign-in ends each refusal a session may mend — a private post, and Instagram's
  // limit for anonymous readers, which are other failures too — and a robot check's as well.
  if (refusal !== undefined && refusal.failure !== PageFailure.Robot) {
    refusal.mendable = SIGN_IN.test(errorsIn(stderr));
  }
  return refusal;
}

const MOST_SAID_CHARS = 300;

// The site's own words, for the log a person pastes into a report (#679): without the page's id,
// which yt-dlp puts first, nor an address.
function saidIn(stderr: string): string {
  return errorsIn(stderr)
    .replace(/\n.*/s, '')
    .replace(/^ERROR: (?:\[[^\]]*\] (?:[^\s:]+: )?)?/, '')
    .replace(/\bhttps?:\/\/\S+/gi, '<link>')
    .slice(0, MOST_SAID_CHARS);
}

function errorsIn(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith('ERROR:'))
    .join('\n');
}

// A session's cookies as yt-dlp reads them, in Netscape's format: a line each, its fields parted by
// tabs. A cookie for the names under its host too has a domain that begins with a dot, and one that
// says otherwise has yt-dlp refuse the whole file.
function cookieFileOf(cookies: readonly SessionCookie[]): string {
  const yes = (value: boolean) => (value ? 'TRUE' : 'FALSE');
  const lines = cookies.map(({ name, value, domain, path, secure, httpOnly, hostOnly, expires }) =>
    [
      `${httpOnly ? '#HttpOnly_' : ''}${hostOnly ? '' : '.'}${domain.replace(/^\./, '')}`,
      yes(!hostOnly),
      path,
      yes(secure),
      String(Math.max(0, Math.floor(expires ?? 0))),
      name,
      value,
    ].join('\t'),
  );
  return `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`;
}

function sayingNothing<T extends PageError>(error: T): T {
  error.saidNothing = true;
  return error;
}

function causeOf(stderr: string): PageError | undefined {
  const errors = errorsIn(stderr);
  if (NOT_A_KNOWN_SITE.test(errors) || NO_VIDEO.test(errors)) return undefined;
  if (BUSY.test(errors)) return new PageError(PageFailure.SiteBusy, 'The site did not answer.');
  if (PROTECTED.test(errors)) return new PageError(PageFailure.Drm, 'The video is protected.');
  if (ROBOT.test(errors)) {
    return new PageError(PageFailure.Robot, 'The site took the reader for a robot.');
  }
  if (UNAVAILABLE.test(errors)) {
    return new PageError(PageFailure.VideoUnavailable, 'The site says the video cannot be played.');
  }
  if (SIGN_IN.test(errors)) {
    return new PageError(PageFailure.SignIn, 'The site shows the page only to a signed-in person.');
  }
  // An error no rule knows, or not one line of yt-dlp's own: never taken for a page with no
  // video, which would save a site's HTML where its video was asked for.
  const unread = new PageError(PageFailure.Unreadable, 'The page could not be read.');
  return errors === '' ? sayingNothing(unread) : unread;
}

const NOT_STARTED = 'The reader of pages could not be started.';

class NotStarted extends PageError {
  constructor(cause: unknown) {
    super(PageFailure.Unreadable, NOT_STARTED, { cause });
  }
}

// Said of a system short of something, or of a link too long for a command, not of the program.
const NOT_THE_PROGRAM = new Set(['EMFILE', 'ENFILE', 'EAGAIN', 'ENOMEM', 'E2BIG', 'ENAMETOOLONG']);

function notStarted(cause: unknown): Error {
  const { code = '' } = cause as { code?: string };
  return sayingNothing(
    NOT_THE_PROGRAM.has(code)
      ? new PageError(PageFailure.Unreadable, NOT_STARTED, { cause })
      : new NotStarted(cause),
  );
}

// Node tells some refusals of the system by the child's `error`, and throws the others at once.
function started<T>(start: () => T): T {
  try {
    return start();
  } catch (error) {
    throw notStarted(error);
  }
}

export interface YtDlpOptions {
  // The program to run: yt-dlp itself, or whatever stands in for it. Asked at each read: the build
  // in use changes when a newer one is taken (docs/adr/0011), and a read under way keeps its own.
  readonly command: string | (() => string);
  // Told of a program that could not be started. When another is named after it, the read runs that.
  readonly onNotStarted?: (command: string) => void;
  // Arguments that come before Scia's own: a script, when `command` is an interpreter.
  readonly prefix?: readonly string[];
  // A page that has said nothing by then is given up, and so is its title alone: a build that
  // starts slowly — on a person's Windows, the first run of one just fetched — is as slow for
  // either (#399).
  readonly timeoutMs: number;
  // Where each run gets a folder of its own for its temporary files, removed when it ends: the
  // builds of yt-dlp unpack themselves there — 30 MB — and leave it behind when they are stopped.
  readonly tempDir: string;
  // What this engine's runs' folders are named with (`runPrefixOf`): those left as it starts were
  // left by its runs before.
  readonly runPrefix: string;
  readonly mostOutputBytes?: number;
  // The list of certificates the program that runs is given in place of its own, which it holds too;
  // undefined where it keeps its own alone (docs/adr/0043).
  readonly certificates?: (command: string) => Promise<string | undefined>;
  readonly logger: Logger;
}

// The name a profile's runs' folders begin with, in the system's temporary folder, which every
// Scia on the computer shares: what one engine clears as it starts is never another's read. A hash
// of the profile's folder, whose path names the person's account. Each folder is still made by
// `mkdtemp`, whole and unforeseeable, never in a folder of a known name: on Linux every user shares
// the temporary folder, and another could make that folder first, or a link in its place (#174).
export function runPrefixOf(dataDir: string): string {
  const profile = createHash('sha256').update(dataDir).digest('hex').slice(0, 16);
  return `scia-yt-dlp-${profile}-`;
}

const CERTIFICATES = 'certificates.pem';

// yt-dlp's whole environment, built from nothing: the engine's own holds the API's token, which
// is no business of a program that reads pages. SystemRoot is what Windows' network needs.
function environmentOf(temp: string, hasCertificates: boolean): Record<string, string> {
  const systemRoot = process.env.SystemRoot;
  return {
    ...(systemRoot === undefined ? {} : { SystemRoot: systemRoot }),
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
    // By its name alone, from the folder it runs in: yt-dlp opens no path with letters outside
    // Windows' code page, and the folder is named by the person's account.
    ...(hasCertificates ? { SSL_CERT_FILE: CERTIFICATES } : {}),
  };
}

// What one run asks of yt-dlp, and how long and how much it may answer.
interface Ask {
  readonly told: readonly string[];
  readonly timeoutMs: number;
  readonly mostOutputBytes: number;
  // The session of the page's site, when the page is read as the person (docs/adr/0034).
  readonly session?: readonly SessionCookie[] | undefined;
}

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

// yt-dlp's builds unpack themselves and read the page in a second process, which inherits the
// output: ending the first alone leaves the second reading, and the output open (#170). So the
// whole tree is ended — on Windows by taskkill, elsewhere as the process group it leads.
const APART = process.platform !== 'win32';

function endTree(child: ChildProcess): void {
  const { pid } = child;
  if (pid === undefined) return;
  if (APART) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    return;
  }
  // No taskkill, or one that cannot start or ends nothing: the first process is ended alone.
  const taskkill = windowsProgram('taskkill.exe');
  if (taskkill === undefined) {
    child.kill();
    return;
  }
  spawn(taskkill.file, ['/PID', String(pid), '/T', '/F'], {
    env: { ...taskkill.env },
    stdio: 'ignore',
    windowsHide: true,
  })
    .on('error', () => child.kill())
    .on('exit', (code) => {
      if (code !== 0) child.kill();
    });
}

// Once Scia has ended the reader, what still holds its output — a process no tree reaches, its
// parent gone — is not waited for.
const OUTPUT_GRACE_MS = 1000;

// Windows may hold the files of a process that has just closed a moment longer: a run's folder is
// tried again a while, whole each time — a second and a half in all, well inside the five seconds
// main gives the engine to stop at a quit (`STOP_LIMIT_MS`), which waits for its reads. Never by
// `rm`'s own retries, which it makes again at every level of the tree, and which multiply: a
// folder held for good took over a minute to give up (#174), and one held deeper, minutes.
const REMOVAL_TRIES = 6;
const REMOVAL_BACKOFF_MS = 100;

async function removeRun(folder: string): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      if (tries >= REMOVAL_TRIES) throw error;
      await sleep(tries * REMOVAL_BACKOFF_MS);
    }
  }
}

// How many of the entries that are no run of this account's a line of the log names.
const NOT_OURS_NAMED = 5;

// The adapter of PageReader over yt-dlp, run once per page (docs/adr/0009).
export class YtDlp implements PageReader {
  readonly #options: YtDlpOptions;

  constructor(options: YtDlpOptions) {
    this.#options = options;
  }

  // The reader as the engine starts it: the folders its runs before left are removed first, at a
  // time no read runs from them. One that cannot be removed — a process no tree reached still
  // running from it (#174) — is left for a later start, never a reason not to start.
  static async open(options: YtDlpOptions): Promise<YtDlp> {
    const { tempDir, runPrefix, logger } = options;
    // Where the system has accounts: this one's (Windows gives each its own temporary folder).
    const account = process.getuid?.();
    // A folder not there yet holds nothing; one that cannot be read is said by the first read.
    const entries = await readdir(tempDir).catch(() => []);
    const notOurs: string[] = [];
    for (const entry of entries.filter((name) => name.startsWith(runPrefix))) {
      const path = join(tempDir, entry);
      try {
        // On Linux every account writes in the system's temporary folder, and anyone can make one
        // of this name: removed by its name, what is in it could be swapped for a link while `rm`
        // walks it, and the person's own files removed (CVE-2022-21658). Only a folder this account
        // made is removed — a run's, made by `mkdtemp`, which no other account can write in.
        const found = await lstat(path);
        if (!found.isDirectory() || (account !== undefined && found.uid !== account)) {
          notOurs.push(entry);
          continue;
        }
        await rm(path, { recursive: true, force: true });
      } catch (error) {
        logger.warn('yt_dlp_run_not_removed', { entry, error: describeFailure(error) });
      }
    }
    // One line, however many another account made (#372).
    if (notOurs.length > 0) {
      const entries = notOurs.slice(0, NOT_OURS_NAMED);
      logger.warn('yt_dlp_runs_not_ours', { entries, count: notOurs.length });
    }
    return new YtDlp(options);
  }

  async read(
    url: string,
    signal: AbortSignal,
    session?: readonly SessionCookie[],
  ): Promise<PageMedia | PagePost | undefined> {
    return this.#read(url, signal, session, isPostSite(url));
  }

  async #read(
    url: string,
    signal: AbortSignal,
    session: readonly SessionCookie[] | undefined,
    asPost: boolean,
  ): Promise<PageMedia | PagePost | undefined> {
    const asVisitor = session === undefined;
    const run = await this.#inFolderOfItsOwn(url, signal, {
      told: [...READ, ...(asPost ? [NO_FORMAT_GIVEN] : START_OF_A_LIST)],
      timeoutMs: this.#options.timeoutMs,
      mostOutputBytes: this.#options.mostOutputBytes ?? MOST_OUTPUT_BYTES,
      session,
    });
    if (run.code !== 0) {
      const refusal = refusalOf(run.stderr);
      if (refusal === undefined) return undefined;
      // Never of a read with a session (docs/adr/0034).
      if (asVisitor) refusal.cause = saidIn(run.stderr);
      throw refusal;
    }
    let info: z.infer<typeof infoSchema>;
    try {
      info = infoSchema.parse(JSON.parse(run.stdout));
    } catch (error) {
      throw new PageError(
        PageFailure.Unreadable,
        'The reader said something Scia does not understand.',
        // Its kind alone: a parser quotes what it could not read, a format's cookies among it.
        { cause: error instanceof Error ? error.name : undefined },
      );
    }
    try {
      // A post of several items, of a site whose post may be one (#208): its items, each read as a
      // post of one is. Any other list is not one video.
      if (info._type === 'playlist' && isPostReader(info.extractor_key)) {
        // One that another site's page handed over was read for its first item alone.
        return asPost ? postOf(info, url, asVisitor) : await this.#read(url, signal, session, true);
      }
      if (info._type !== undefined && info._type !== 'video') {
        throw new PageError(
          info._type === 'playlist' ? PageFailure.Playlist : PageFailure.Unreadable,
          'The page is not one video.',
        );
      }
      return mediaOf(info, url, nameOf(info), asVisitor);
    } catch (error) {
      if (error instanceof PageError) error.title = nameOf(info);
      throw error;
    }
  }

  // The same request as a read, under the same rules, for one line: the title, made one line of
  // text a row can show (#285).
  async readTitle(url: string, signal: AbortSignal): Promise<string | undefined> {
    const run = await this.#inFolderOfItsOwn(url, signal, {
      told: isPostSite(url) ? POST_TITLE : TITLE,
      timeoutMs: this.#options.timeoutMs,
      mostOutputBytes: MOST_TITLE_BYTES,
    });
    if (run.code !== 0) {
      const refusal = refusalOf(run.stderr);
      if (refusal === undefined) return undefined;
      throw refusal;
    }
    const lines = run.stdout.split(/\r?\n/).filter((line) => line !== '');
    // A post of several items is named by its own line, the last (`POST_TITLE`).
    const post = isPostSite(url) && lines.length > 1 ? lines.at(-1) : undefined;
    const [line] = post === undefined ? lines : [post];
    if (line === undefined) return undefined;
    // A line for each video: the page is a list, and its title no one video's.
    if (post === undefined && lines.length > 1) {
      throw new PageError(PageFailure.Playlist, 'The page is not one video.');
    }
    let printed: unknown;
    try {
      printed = JSON.parse(line);
    } catch (error) {
      throw new PageError(PageFailure.Unreadable, 'The reader printed no title.', {
        cause: error,
      });
    }
    // A post's line is what names it (`POST_TITLE`), named as its read names it; any other page's,
    // its title alone. A last line that is not the post's own leaves a list no one video.
    const naming = namingSchema.safeParse(printed).data;
    if (
      post !== undefined &&
      (naming?._type !== 'playlist' || !isPostReader(naming.extractor_key))
    ) {
      throw new PageError(PageFailure.Playlist, 'The page is not one video.');
    }
    const title = isPostSite(url) ? nameOfPrinted(printed) : printed;
    if (typeof title !== 'string') {
      throw new PageError(PageFailure.Unreadable, 'The reader printed no title.');
    }
    return titleOfVideo(title);
  }

  async #inFolderOfItsOwn(url: string, signal: AbortSignal, ask: Ask): Promise<Run> {
    signal.throwIfAborted();
    await mkdir(this.#options.tempDir, { recursive: true });
    const temp = await mkdtemp(join(this.#options.tempDir, this.#options.runPrefix));
    const { session } = ask;
    const cookieFile = session === undefined ? undefined : join(temp, 'cookies.txt');
    try {
      if (session !== undefined && cookieFile !== undefined) {
        // This account's alone to read; on Windows, as its temporary folder is.
        await writeFile(cookieFile, cookieFileOf(session), { mode: 0o600, flag: 'wx' });
      }
      const command = this.#command();
      try {
        return await this.#runWithCertificates(command, url, temp, signal, ask, cookieFile);
      } catch (error) {
        if (!(error instanceof NotStarted)) throw error;
        this.#options.onNotStarted?.(command);
        const next = this.#command();
        if (next === command) throw error;
        return await this.#runWithCertificates(next, url, temp, signal, ask, cookieFile);
      }
    } finally {
      // By itself and first: the folder may be held, the session does not wait for it.
      if (cookieFile !== undefined) await this.#remove(cookieFile, 'session_file_not_removed');
      // After the process has closed, whatever ended it. A process no tree reached may still run
      // from it (#174): the read keeps what became of it, and the folder is left to the next start.
      await this.#remove(temp, 'yt_dlp_run_not_removed');
    }
  }

  async #runWithCertificates(
    command: string,
    url: string,
    temp: string,
    signal: AbortSignal,
    ask: Ask,
    cookieFile: string | undefined,
  ): Promise<Run> {
    const certificates = await this.#options.certificates?.(command);
    if (certificates !== undefined) {
      await writeFile(join(temp, CERTIFICATES), certificates, { mode: 0o600 });
    }
    const hasCertificates = certificates !== undefined;
    return this.#run(command, url, temp, signal, ask, cookieFile, hasCertificates);
  }

  async #remove(path: string, failed: string): Promise<void> {
    try {
      await removeRun(path);
    } catch (error) {
      this.#options.logger.warn(failed, { error: describeFailure(error) });
    }
  }

  #command(): string {
    const { command } = this.#options;
    return typeof command === 'string' ? command : command();
  }

  #run(
    command: string,
    url: string,
    temp: string,
    signal: AbortSignal,
    ask: Ask,
    cookieFile: string | undefined,
    hasCertificates: boolean,
  ): Promise<Run> {
    return new Promise((resolve, reject) => {
      // Stopped while its folder was being made: an abort that has happened is never heard again.
      if (signal.aborted) {
        reject(signal.reason as Error);
        return;
      }
      const { prefix = [] } = this.#options;
      const { told, timeoutMs, mostOutputBytes } = ask;
      const cookies = cookieFile === undefined ? ['--no-cookies'] : ['--cookies', cookieFile];
      // Only with the list: alone, it would have yt-dlp take the system's in place of its own.
      const trusting = hasCertificates ? ['--compat-options', 'no-certifi'] : [];
      const child = started(() =>
        spawn(command, [...prefix, ...told, ...ALWAYS, ...cookies, ...trusting, '--', url], {
          ...(hasCertificates ? { cwd: temp } : {}),
          env: environmentOf(temp, hasCertificates),
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          detached: APART,
        }),
      );
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outBytes = 0;
      let release: NodeJS.Timeout | undefined;
      const letOutputGo = () => {
        release ??= setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, OUTPUT_GRACE_MS);
      };
      child.on('close', () => {
        clearTimeout(release);
      });
      // Settled only once the process has closed: its folder is removed after, not under it.
      let outcome: (() => void) | undefined;
      const end = (settle: () => void) => {
        if (outcome !== undefined) return;
        outcome = settle;
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        if (child.exitCode === null && child.signalCode === null) endTree(child);
        else letOutputGo();
      };
      child.on('exit', () => {
        if (outcome !== undefined) letOutputGo();
      });
      const timer = setTimeout(() => {
        end(() => {
          reject(
            sayingNothing(new PageError(PageFailure.SiteBusy, 'The page said nothing in time.')),
          );
        });
      }, timeoutMs);
      const stop = () => {
        end(() => {
          reject(signal.reason as Error);
        });
      };
      signal.addEventListener('abort', stop, { once: true });
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.byteLength;
        if (outBytes > mostOutputBytes) {
          end(() => {
            reject(new PageError(PageFailure.Unreadable, 'The page said far too much.'));
          });
          return;
        }
        out.push(chunk);
      });
      let errBytes = 0;
      child.stderr.on('data', (chunk: Buffer) => {
        err.push(chunk);
        errBytes += chunk.byteLength;
        while (errBytes > MOST_ERROR_BYTES && err.length > 1)
          errBytes -= err.shift()?.byteLength ?? 0;
      });
      child.on('error', (error) => {
        end(() => {
          reject(notStarted(error));
        });
        // A program that never started never closes.
        outcome?.();
      });
      child.on('close', (code) => {
        end(() => {
          resolve({
            code,
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(err).toString('utf8'),
          });
        });
        outcome?.();
      });
    });
  }
}
