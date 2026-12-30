import {
  type AudioContainer,
  IMAGE_CONTAINERS,
  type ImageContainer,
  type MediaInfo,
  PageFailure,
  VIDEO_CONTAINERS,
  type VideoContainer,
} from '@scia/core';
import type { VisitorCookie } from './cookies.ts';
import type { RequestHeaders } from './remote-source.ts';

// What the addresses a stream's playlist names are asked with, beside their own query: a site that
// signs its playlist may name its pieces with no signature (#872).
export interface StreamQueries {
  readonly pieces: string;
  readonly key: string;
}

// One way a site offers the video of a page, as its reader describes it.
export interface PageFormat {
  readonly url: string;
  // How it is fetched: `http`/`https` is one file; `m3u8`, `m3u8_native`, `http_dash_segments`
  // and the rest are streams.
  readonly protocol: string;
  // A container of sound only for a format with no picture: the sound of a picture offered apart.
  // A container of an image only for the image of a post (#451), which its reader makes.
  readonly ext: VideoContainer | AudioContainer | ImageContainer;
  // `none` when the format has no picture, or no sound; undefined when the site does not say.
  readonly vcodec: string | undefined;
  readonly acodec: string | undefined;
  // The video it is of has no sound at all, as its site says.
  readonly isSilent?: boolean;
  readonly height: number | null;
  readonly hasDrm: boolean;
  // What the site asks a client to send with the request: kept with the format.
  readonly headers: RequestHeaders;
  // What its site gave a visitor, sent only to the addresses each is for.
  readonly cookies?: readonly VisitorCookie[] | undefined;
  // Of a sound: its bitrate, in kbit/s, when the site says.
  readonly bitrate: number | null;
  // How much the site prefers its language: the video's own above a dubbed one; null when it
  // does not say.
  readonly languagePreference: number | null;
  // The most bytes one request of it may ask, as its reader names it; null asks a connection's
  // whole range at once. googlevideo holds a longer range to about twice the video's bitrate
  // (#421, docs/adr/0030).
  readonly requestBytes: number | null;
  // Of a stream alone.
  readonly streamQueries?: StreamQueries | null;
  // What its reader calls it, the same at every read.
  readonly formatId?: string | undefined;
  // The manifest that names it beside others, when one does.
  readonly manifest?: string | undefined;
  // How long the page says its video lasts, whatever the format gives; null when it does not say.
  readonly videoSeconds?: number | null;
}

// Below this, a request size is no size: a request per few kilobytes would cost the host more
// than it gives.
export const LEAST_REQUEST_BYTES = 1024 * 1024;

// A request size as a reader or a stored state says it: a whole count of bytes, LEAST_REQUEST_BYTES
// at least, or none.
export function requestBytesOf(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= LEAST_REQUEST_BYTES
    ? (value as number)
    : null;
}

// The format a download fetches, and what the row says of it.
// How its bytes are fetched: as one file, as the pieces of an HLS stream made into an mp4, or as
// a picture and a sound in two files, joined into one (docs/adr/0021, 0040). The sound of a stream
// may be in a playlist of its own (#877).
export type MediaKind = 'file' | 'hls' | 'pair';

export interface MediaSource {
  readonly url: string;
  readonly headers: RequestHeaders;
  readonly cookies?: readonly VisitorCookie[] | undefined;
  readonly requestBytes: number | null;
  // Of a stream alone.
  readonly streamQueries?: StreamQueries | null;
  // Of a stream, and of its sound: which of the page's it is, however its address changes.
  readonly formatId?: string | null;
}

// Of a picture and a sound apart, `url` and `headers` are the picture's, and `sound` the sound's.
export interface ChosenMedia extends MediaSource {
  readonly kind: MediaKind;
  readonly info: MediaInfo;
  readonly sound?: MediaSource;
  // Of a stream alone.
  readonly videoSeconds?: number | null;
}

export class PageError extends Error {
  override readonly name = 'PageError';
  readonly failure: PageFailure;
  // What the page's site calls it, when it was read before it was refused (#652).
  title: string | undefined;
  // The site may show the page to a signed-in person: worth one more read with the session of the
  // site, where the person handed one over (docs/adr/0034).
  mendable = false;
  // The reader itself said nothing of the page: it did not start, ended with no word of its own, or
  // ran out of its time (#869).
  saidNothing = false;

  constructor(failure: PageFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.failure = failure;
  }
}

const ONE_FILE = new Set(['http', 'https']);
// The pieces of an HLS stream, which the engine makes into an mp4 (docs/adr/0010). DASH is not one.
const HLS = new Set(['m3u8', 'm3u8_native']);
const VIDEO: ReadonlySet<string> = new Set(VIDEO_CONTAINERS);
const IMAGE: ReadonlySet<string> = new Set(IMAGE_CONTAINERS);

// A file a site names by its address alone: a picture, in the container its path names, or the one
// told. Undefined for an address that is none; a PageError for a container Scia does not know.
export function oneFileOf(
  url: string,
  container?: VideoContainer,
  headers: RequestHeaders = {},
): PageFormat | undefined {
  if (!URL.canParse(url)) return undefined;
  const { protocol, pathname } = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:') return undefined;
  const named = pathname.slice(pathname.lastIndexOf('.') + 1).toLowerCase();
  const ext = container ?? IMAGE_CONTAINERS.find((each) => each === named);
  if (ext === undefined) {
    throw new PageError(
      PageFailure.FormatUnsupported,
      'The picture is in a container Scia does not know.',
    );
  }
  return {
    url,
    protocol: protocol.slice(0, -1),
    ext,
    vcodec: undefined,
    acodec: undefined,
    height: null,
    hasDrm: false,
    headers,
    bitrate: null,
    languagePreference: null,
    requestBytes: null,
  };
}

const kindOf = (format: PageFormat): MediaKind => (HLS.has(format.protocol) ? 'hls' : 'file');
// A stream becomes an mp4 whatever its pieces are.
const containerOf = (format: PageFormat) => (kindOf(format) === 'hls' ? 'mp4' : format.ext);

// A picture with no sound is half of a video, unless the video is silent.
function isOneVideo(format: PageFormat): boolean {
  return (
    (ONE_FILE.has(format.protocol) || HLS.has(format.protocol)) &&
    VIDEO.has(format.ext) &&
    !format.hasDrm &&
    format.vcodec !== 'none' &&
    (format.acodec !== 'none' || format.isSilent === true)
  );
}

// What Scia joins (the owner, #99, #239). In an mp4, H.264, which every player opens, and AV1, for
// a higher quality; never HEVC, which Windows plays only with a paid extension. In a webm, VP9 and
// AV1. The first of each is the one taken at as many lines: VP9's second profile is for screens of
// more colours, and looks washed out on the others.
const PAIRS = {
  mp4: {
    pictures: [/^(avc1|avc3|h264)\b/i, /^av01\b/i],
    sounds: ['m4a', 'mp4'],
    sound: /^(mp4a|aac)\b/i,
  },
  webm: {
    pictures: [/^(vp9$|vp9\.0|vp09\.00)/i, /^(vp9|vp09|av01)\b/i],
    sounds: ['webm'],
    sound: /^(opus|vorbis)\b/i,
  },
} as const;
export type JoinedContainer = keyof typeof PAIRS;

// The joins Scia makes, each refused to a download by itself: of two files into either container,
// and of a stream's two playlists into an mp4 (#877).
export const JOINS = ['mp4', 'webm', 'stream'] as const satisfies readonly (
  JoinedContainer | 'stream'
)[];
export type Join = (typeof JOINS)[number];
export const joinedInto = (join: Join): JoinedContainer => (join === 'stream' ? 'mp4' : join);

const isOneFile = (format: PageFormat) => ONE_FILE.has(format.protocol) && !format.hasDrm;
const isStream = (format: PageFormat) => HLS.has(format.protocol) && !format.hasDrm;

// How one file, a pair and a stream stand at as many lines: one file is fetched as it stands, a
// pair is two files to join, a stream pieces to put together, with its sound apart to join too.
const WAY = { file: 2, pair: 1, hls: 0 } as const;
const wayOf = ({ kind, sound }: ChosenMedia) =>
  kind === 'hls' && sound !== undefined ? -1 : WAY[kind];

// Higher is better: an mp4 — every player opens one, and it is what the owner asked for (#89) —
// then the lines of picture, then the way it is fetched.
const rank = (media: ChosenMedia): readonly number[] => [
  media.info.ext === 'mp4' ? 1 : 0,
  media.info.height ?? -1,
  wayOf(media),
];

// Of sounds: the video's own language, then the bitrate.
const soundRank = (format: PageFormat): readonly number[] => [
  format.languagePreference ?? 0,
  format.bitrate ?? 0,
];

function isAtLeast(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

// The best by `by`; between equals the later one.
function bestOf<T>(offered: readonly T[], by: (one: T) => readonly number[]): T | undefined {
  let best: T | undefined;
  for (const one of offered) {
    if (best === undefined || isAtLeast(by(one), by(best))) best = one;
  }
  return best;
}

const cookiesOf = ({ cookies }: PageFormat): Pick<MediaSource, 'cookies'> =>
  cookies?.length ? { cookies } : {};

// One file or a stream, as it is fetched.
function asChosen(format: PageFormat): ChosenMedia {
  const kind = kindOf(format);
  return {
    url: format.url,
    headers: format.headers,
    ...cookiesOf(format),
    // A stream's pieces are each a request of their own.
    requestBytes: kind === 'file' ? format.requestBytes : null,
    ...(kind === 'hls' && {
      streamQueries: format.streamQueries ?? null,
      videoSeconds: format.videoSeconds ?? null,
      formatId: format.formatId ?? null,
    }),
    kind,
    // A container of a video: isOneVideo took no other.
    info: { ext: containerOf(format) as VideoContainer, height: format.height },
  };
}

// The best picture and the best sound offered apart that are joined into one `ext`, if any: in two
// files, or in two playlists.
function pairOf(formats: readonly PageFormat[], join: Join): ChosenMedia | undefined {
  const ext = joinedInto(join);
  const kind = join === 'stream' ? 'hls' : 'pair';
  const isOfKind = kind === 'pair' ? isOneFile : isStream;
  const { pictures, sounds, sound: soundCodec } = PAIRS[ext];
  const codecOf = ({ vcodec }: PageFormat) =>
    pictures.findIndex((codec) => codec.test(vcodec ?? ''));
  const picture = bestOf(
    formats.filter(
      (format) =>
        isOfKind(format) &&
        format.ext === ext &&
        format.acodec === 'none' &&
        codecOf(format) !== -1,
    ),
    (format) => [format.height ?? -1, -codecOf(format)],
  );
  const sound = bestOf(
    formats.filter(
      (format) =>
        isOfKind(format) &&
        sounds.some((each) => each === format.ext) &&
        format.vcodec === 'none' &&
        // A playlist of sound does not say its codec: the join reads it, and refuses another.
        (soundCodec.test(format.acodec ?? '') || (kind === 'hls' && format.acodec === undefined)),
    ),
    // Playlists name no bitrate of a sound: their reader lists the best last. One of the same
    // manifest was made to be played with the picture.
    kind === 'hls' ? ({ manifest }) => [manifest === picture?.manifest ? 1 : 0] : soundRank,
  );
  if (picture === undefined || sound === undefined) return undefined;
  return {
    url: picture.url,
    headers: picture.headers,
    ...cookiesOf(picture),
    info: { ext, height: picture.height },
    kind,
    ...(kind === 'pair'
      ? {
          requestBytes: picture.requestBytes,
          sound: {
            url: sound.url,
            headers: sound.headers,
            ...cookiesOf(sound),
            requestBytes: sound.requestBytes,
          },
        }
      : {
          requestBytes: null,
          streamQueries: picture.streamQueries ?? null,
          videoSeconds: picture.videoSeconds ?? null,
          formatId: picture.formatId ?? null,
          sound: {
            url: sound.url,
            headers: sound.headers,
            ...cookiesOf(sound),
            requestBytes: null,
            streamQueries: sound.streamQueries ?? null,
            formatId: sound.formatId ?? null,
          },
        }),
  };
}

// The best the site offers that Scia can fetch, not protected: one file or a stream with picture
// and sound, or a picture and a sound offered apart, which Scia joins (docs/adr/0021, 0040), or the
// picture of a silent video. A webm is taken over an mp4 only for more lines of picture (the owner,
// #239). Between equals the later one the site lists, which its reader orders from worst to best.
// Throws a PageError that says why there is none.
// `container`, when given, is the only one taken: a download that already holds bytes of an mp4
// goes on as an mp4, or not at all. `joins` are those Scia may make: a download is not offered
// again the one Scia refused it (#241).
export function chooseMedia(
  formats: readonly PageFormat[],
  container?: string,
  { joins = JOINS }: { readonly joins?: readonly Join[] } = {},
): ChosenMedia {
  const offered = [
    ...formats.filter(isOneVideo).map(asChosen),
    ...joins.map((join) => pairOf(formats, join)),
  ]
    .filter((media) => media !== undefined)
    .filter(({ info }) => container === undefined || info.ext === container);
  const best = bestOf(offered, rank);
  if (best !== undefined) {
    const webm = bestOf(
      offered.filter(({ info }) => info.ext === 'webm'),
      rank,
    );
    // Lines the site does not name are no reason to leave the mp4.
    const hasMore = best.info.height !== null && (webm?.info.height ?? 0) > best.info.height;
    return webm !== undefined && hasMore ? webm : best;
  }
  // The image of a post (#451): taken only when the page offers nothing but images, never beside
  // a video. Before the checks below, which would read an image, with no codec named, as a picture
  // they cannot fetch.
  if (formats.length > 0 && formats.every((format) => IMAGE.has(format.ext))) {
    const image = bestOf(
      formats.filter(
        (format) => isOneFile(format) && (container === undefined || format.ext === container),
      ),
      () => [],
    );
    if (image === undefined) {
      throw new PageError(PageFailure.FormatUnsupported, 'The image is not one Scia can fetch.');
    }
    return {
      url: image.url,
      headers: image.headers,
      requestBytes: null,
      kind: 'file',
      info: { ext: image.ext as ImageContainer, height: null },
    };
  }
  if (formats.length === 0) {
    throw new PageError(PageFailure.Unreadable, 'The page offers no format of the video.');
  }
  // Protected when every format with a picture is: a sound alone that is not protected does not
  // make the video fetchable.
  const pictures = formats.filter((format) => format.vcodec !== 'none');
  if (pictures.length > 0 && pictures.every((format) => format.hasDrm)) {
    throw new PageError(PageFailure.Drm, 'The video is protected.');
  }
  throw new PageError(
    PageFailure.FormatUnsupported,
    'The video is offered only as DASH, or as picture and sound apart in forms Scia does not join.',
  );
}
