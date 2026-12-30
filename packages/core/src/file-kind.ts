import { fileNameFromUrl, sanitizeFileName, WINDOWS_DROPS_AT_THE_END } from './file-name.ts';
import { withoutTrailing } from './text.ts';

export const FileKind = {
  Video: 'video',
  Audio: 'audio',
  Image: 'image',
  Archive: 'archive',
  Document: 'document',
  Program: 'program',
  Other: 'other',
} as const;
export type FileKind = (typeof FileKind)[keyof typeof FileKind];

const EXTENSIONS: Readonly<Record<Exclude<FileKind, 'other'>, readonly string[]>> = {
  video: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'm4v', 'mpg', 'mpeg', '3gp'],
  audio: ['mp3', 'flac', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'wma'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'heic', 'tiff'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst', 'tgz', 'iso'],
  document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'txt', 'epub'],
  // What a system runs, installs, or lets change it, at a press: the interface asks once more
  // before opening one. Drawn from what Windows hands to a program of its own without asking
  // (PATHEXT, and the kinds its shell runs: scripts, shortcuts, installers, registry files,
  // what a program of its own opens and runs code from),
  // plus the packages of the other systems. A document that can carry macros is not here: its
  // program asks, and the system's mark makes it.
  program: [
    ...['exe', 'com', 'scr', 'pif', 'cpl', 'msc'],
    ...['bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta'],
    ...['msi', 'msp', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller'],
    ...['lnk', 'url', 'scf', 'reg', 'inf'],
    ...['chm', 'application', 'appref-ms', 'msu', 'diagcab', 'wsc', 'sct', 'xll'],
    ...['sh', 'deb', 'rpm', 'appimage', 'apk', 'dmg', 'pkg', 'jar'],
  ],
};

const KIND_OF_EXTENSION = new Map<string, FileKind>(
  Object.entries(EXTENSIONS).flatMap(([kind, extensions]) =>
    extensions.map((extension) => [extension, kind as FileKind] as const),
  ),
);

// A system decides what to do with a file from its last extension, whatever stands before it
// ("holiday.jpg.scr", "setup.tar.exe", a bare ".cmd"), and Windows first drops the dots and
// spaces a name ends with. A host chooses the name: the kind is read as the system will.
export function lastExtension(name: string): string {
  const read = withoutTrailing(name, WINDOWS_DROPS_AT_THE_END);
  const dot = read.lastIndexOf('.');
  return dot < 0 ? '' : read.slice(dot + 1).toLowerCase();
}

export function fileKindOfName(name: string): FileKind {
  return KIND_OF_EXTENSION.get(lastExtension(name)) ?? FileKind.Other;
}

// The extension of a file whose host says what it is and not what it is called. No program is here: a
// host that serves one has to write its extension itself. Nor what a host says when it does not know:
// "text/plain", "application/octet-stream".
const EXTENSION_OF_TYPE = new Map([
  ['application/epub+zip', 'epub'],
  ['application/gzip', 'gz'],
  ['application/json', 'json'],
  ['application/msword', 'doc'],
  ['application/pdf', 'pdf'],
  ['application/rtf', 'rtf'],
  ['application/vnd.ms-excel', 'xls'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.oasis.opendocument.presentation', 'odp'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'ods'],
  ['application/vnd.oasis.opendocument.text', 'odt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.rar', 'rar'],
  ['application/x-7z-compressed', '7z'],
  ['application/x-gzip', 'gz'],
  ['application/x-rar', 'rar'],
  ['application/x-rar-compressed', 'rar'],
  ['application/x-tar', 'tar'],
  ['application/x-zip-compressed', 'zip'],
  ['application/zip', 'zip'],
  ['audio/aac', 'aac'],
  ['audio/flac', 'flac'],
  ['audio/mp3', 'mp3'],
  ['audio/mp4', 'm4a'],
  ['audio/mpeg', 'mp3'],
  ['audio/ogg', 'ogg'],
  ['audio/wav', 'wav'],
  ['audio/x-flac', 'flac'],
  ['audio/x-m4a', 'm4a'],
  ['audio/x-wav', 'wav'],
  ['image/avif', 'avif'],
  ['image/bmp', 'bmp'],
  ['image/gif', 'gif'],
  ['image/heic', 'heic'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/svg+xml', 'svg'],
  ['image/tiff', 'tiff'],
  ['image/webp', 'webp'],
  ['text/csv', 'csv'],
  ['video/mp4', 'mp4'],
  ['video/mpeg', 'mpg'],
  ['video/quicktime', 'mov'],
  ['video/webm', 'webm'],
  ['video/x-m4v', 'm4v'],
  ['video/x-matroska', 'mkv'],
  ['video/x-msvideo', 'avi'],
]);
// Three digits are a part of an archive (".001"); a number alone is a version.
const OWN_EXTENSION = /\.(?:\d{3}|(?=\d*[a-z])[a-z\d]{1,20})$/i;
const SERVER_SCRIPT = /\.(?:php|aspx?|ashx|jsp|cgi)$/i;

// A name with no extension opens in nothing: it takes the one of the type its host declares, as in a
// browser, and so does one that ends in the script that sent the file ("download.php").
export function withExtensionOf(name: string, contentType: string | null): string {
  const extension = EXTENSION_OF_TYPE.get(mediaType(contentType));
  if (extension === undefined) return name;
  const own = name.replace(SERVER_SCRIPT, '');
  return OWN_EXTENSION.test(own) ? own : sanitizeFileName(`${own}.${extension}`);
}

// What the browser extension saw of a response while a page loaded.
export interface ObservedResponse {
  readonly url: string;
  readonly contentType: string | null;
  readonly contentLength: number | null;
  // The name its host gives the file beside the address, which may name nothing.
  readonly givenName?: string | undefined;
}

export type MediaKind = typeof FileKind.Video | typeof FileKind.Audio;

// Below this a media response is an interface sound or a preview, not something to keep.
export const MIN_MEDIA_BYTES = 512 * 1024;

// The pieces of an adaptive stream (HLS, DASH): thousands per film, none a file on its own.
// Some hosts call each an `.mp4`, and say what it is of in its name: `output_hls_…` (#766).
const STREAM_FRAGMENT = /\.(ts|m4s|m4f|cmfv|cmfa)$|(?<![a-z\d])hls(?![a-z])/i;
const STREAM_TYPES = ['mpegurl', 'dash+xml', 'mp2t'];
const UNTYPED = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function isMedia(kind: FileKind): kind is MediaKind {
  return kind === FileKind.Video || kind === FileKind.Audio;
}

// A response worth offering as "media of this page": a whole video or audio file. Adaptive
// streams are told apart and left out until Scia can assemble them (docs/product/roadmap.md).
export function capturableMediaKind(response: ObservedResponse): MediaKind | undefined {
  const type = mediaType(response.contentType);
  if (STREAM_TYPES.some((stream) => type.includes(stream))) return undefined;
  const name = fileNameFromUrl(response.url);
  if ([name, response.givenName ?? ''].some((said) => STREAM_FRAGMENT.test(said))) return undefined;
  if (response.contentLength !== null && response.contentLength < MIN_MEDIA_BYTES) {
    return undefined;
  }
  if (type.startsWith('video/')) return FileKind.Video;
  if (type.startsWith('audio/')) return FileKind.Audio;
  if (!UNTYPED.has(type)) return undefined;
  const kind = fileKindOfName(name);
  return isMedia(kind) ? kind : undefined;
}
