// Why the video of a page was not downloaded. A page is read by a reader of sites (yt-dlp), and
// what it says is turned into these codes; the person reads the text the renderer maps them to.
export const PageFailure = {
  // The video is protected (DRM): Scia does not get around a protection (CLAUDE.md, "Respect the
  // hosts").
  Drm: 'PAGE_DRM',
  // The site says the video cannot be played from here: removed, private, or not in this country.
  // Scia does not get around any of them.
  VideoUnavailable: 'PAGE_UNAVAILABLE',
  // The site took Scia for a robot: it asks for a check that tells a program from a person, which
  // Scia does not solve (CLAUDE.md, "Respect the hosts").
  Robot: 'PAGE_ROBOT',
  // The site shows the page only to a signed-in person: a login wall, an age check. Scia
  // does not sign in, nor get around any of them (CLAUDE.md, "Respect the hosts").
  SignIn: 'PAGE_SIGN_IN',
  // Nor could it be read with the session the person handed over (docs/adr/0034): it ended, or their
  // account may not see the page.
  SessionRefused: 'PAGE_SESSION_REFUSED',
  // The video, in the form Scia would fetch, is one it does not download yet: DASH, picture and
  // sound apart in forms Scia does not join (docs/adr/0021), or a stream that changes partway
  // (#123).
  FormatUnsupported: 'PAGE_FORMAT_UNSUPPORTED',
  // Its best version was a picture and a sound offered apart, in two files or two streams, and Scia
  // refused to join them — a layout it does not join, or boxes that do not hold together — and the
  // page has no other version Scia downloads (#241, #806, #877, docs/adr/0021).
  NotJoined: 'PAGE_NOT_JOINED',
  // The page lists several items — a playlist, a channel, an album, a post of several (#208) — which Scia does not expand
  // yet (#8).
  Playlist: 'PAGE_PLAYLIST',
  // The video is a live stream, which Scia does not record yet (#121).
  Live: 'PAGE_LIVE',
  // The site did not answer properly — busy, in maintenance, too many requests — or not in time:
  // what waiting can mend.
  SiteBusy: 'PAGE_SITE_BUSY',
  // The reader of pages itself failed: it could not be started, or said something Scia does not
  // understand.
  Unreadable: 'PAGE_UNREADABLE',
} as const;
export type PageFailure = (typeof PageFailure)[keyof typeof PageFailure];

// The containers of a video a page's file may be, which end its name. What a site says beyond them
// — an audio file, a document, a program — is not the video of the page.
export const VIDEO_CONTAINERS = [
  'mp4',
  'm4v',
  'webm',
  'mkv',
  'mov',
  'ogv',
  'flv',
  '3gp',
  'avi',
  'wmv',
] as const;
export type VideoContainer = (typeof VIDEO_CONTAINERS)[number];

// The containers of sound alone. A format in one of them whose site names no codec of picture is
// sound, not a video whose container Scia does not know.
export const AUDIO_CONTAINERS = [
  'mp3',
  'm4a',
  'aac',
  'flac',
  'ogg',
  'oga',
  'opus',
  'wav',
  'wma',
  'weba',
] as const;
export type AudioContainer = (typeof AUDIO_CONTAINERS)[number];

// The containers of an image a page's file may be: a post that is a picture (#451).
export const IMAGE_CONTAINERS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic'] as const;
export type ImageContainer = (typeof IMAGE_CONTAINERS)[number];

// What was taken from a page: the kind of file, and how many lines of picture it has when the
// site says. The row names it ("MP4 1080p", "JPG").
export interface MediaInfo {
  readonly ext: VideoContainer | ImageContainer;
  readonly height: number | null;
}
