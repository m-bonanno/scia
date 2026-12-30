import { IntegrationId, SERVICE_NAME } from './integrations.ts';
import { isUnder, linkHostsOf, SITE_NAME, SiteId } from './site-sessions.ts';

// The domains Bunkr has used, the old ones among them: the one list (the owner, #228). A link of
// one of them, or of one under `app.`, is Bunkr's; Bunkr on a new domain is a new entry here.
export const BUNKR_DOMAINS: readonly string[] = [
  'bunkr.ac',
  'bunkr.ci',
  'bunkr.cr',
  'bunkr.fi',
  'bunkr.ph',
  'bunkr.pk',
  'bunkr.ps',
  'bunkr.si',
  'bunkr.sk',
  'bunkr.ws',
  'bunkr.black',
  'bunkr.red',
  'bunkr.media',
  'bunkr.site',
  'bunkr.ax',
  'bunkr.cat',
  'bunkr.ru',
  'bunkr.su',
  'bunkr.la',
  'bunkr.is',
  'bunkr.to',
  'bunkrr.ru',
  'bunkrr.su',
];

// The sites a link is told by (#900), in the order that decides between two with as many downloads.
export const LinkSite = {
  Reddit: 'reddit',
  Instagram: SiteId.Instagram,
  LinkedIn: 'linkedin',
  TikTok: SiteId.TikTok,
  Facebook: SiteId.Facebook,
  X: SiteId.X,
  YouTube: 'youtube',
  Vimeo: 'vimeo',
  Pornhub: 'pornhub',
  GoogleDrive: 'google-drive',
  GitHub: 'github',
  Mega: 'mega',
  Dropbox: 'dropbox',
  MediaFire: 'mediafire',
  Bunkr: 'bunkr',
} as const;
export type LinkSite = (typeof LinkSite)[keyof typeof LinkSite];

export const LinkPlace = {
  ...LinkSite,
  AllDebrid: IntegrationId.AllDebrid,
  Other: 'other',
} as const;
export type LinkPlace = (typeof LinkPlace)[keyof typeof LinkPlace];

export const LINK_PLACE_NAME: Readonly<Record<LinkPlace, string>> = {
  ...SITE_NAME,
  ...SERVICE_NAME,
  reddit: 'Reddit',
  linkedin: 'LinkedIn',
  youtube: 'YouTube',
  vimeo: 'Vimeo',
  pornhub: 'Pornhub',
  'google-drive': 'Google Drive',
  github: 'GitHub',
  mega: 'MEGA',
  dropbox: 'Dropbox',
  mediafire: 'MediaFire',
  bunkr: 'Bunkr',
  other: 'Other',
};

// The hosts of its pages, its media and its short links, each with the names under it. Never those
// of `SITE_HOSTS`, which decides whose cookies the extension asks for. A short link that may lead
// anywhere, `t.co` or `lnkd.in`, is of no site.
const PLACE_HOSTS: Readonly<Record<Exclude<LinkPlace, 'other'>, readonly string[]>> = {
  reddit: ['reddit.com', 'redd.it', 'redditmedia.com'],
  instagram: [...linkHostsOf(SiteId.Instagram), 'cdninstagram.com'],
  linkedin: ['linkedin.com', 'licdn.com'],
  tiktok: [
    ...linkHostsOf(SiteId.TikTok),
    'tiktokcdn.com',
    'tiktokcdn-us.com',
    'tiktokcdn-eu.com',
    'tiktokv.com',
  ],
  facebook: [...linkHostsOf(SiteId.Facebook), 'fbcdn.net'],
  x: [...linkHostsOf(SiteId.X), 'twimg.com'],
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com', 'ytimg.com'],
  vimeo: ['vimeo.com', 'vimeopro.com', 'vimeocdn.com'],
  // The domains yt-dlp reads as its own.
  pornhub: [
    'pornhub.com',
    'pornhub.net',
    'pornhub.org',
    'pornhubpremium.com',
    'pornhubpremium.net',
    'pornhubpremium.org',
    'phncdn.com',
  ],
  'google-drive': ['drive.google.com', 'drive.usercontent.google.com', 'docs.google.com'],
  github: ['github.com', 'githubusercontent.com'],
  mega: ['mega.nz', 'mega.co.nz'],
  dropbox: ['dropbox.com', 'dropboxusercontent.com', 'db.tt'],
  mediafire: ['mediafire.com'],
  bunkr: BUNKR_DOMAINS,
  alldebrid: ['alldebrid.com'],
};

// Instagram's media also come from the servers of Facebook, under a name of their own.
const isInstagramOnFacebook = (host: string): boolean =>
  host.startsWith('instagram.') && host.endsWith('.fbcdn.net');

// The place of a link, read from its host alone: nothing is asked of anyone.
export function placeOfLink(link: string): LinkPlace {
  if (!URL.canParse(link)) return LinkPlace.Other;
  const { protocol, hostname } = new URL(link);
  if (protocol !== 'https:' && protocol !== 'http:') return LinkPlace.Other;
  if (isInstagramOnFacebook(hostname)) return LinkPlace.Instagram;
  return (
    Object.values(LinkPlace).find(
      (place) => place !== LinkPlace.Other && isUnder(hostname, PLACE_HOSTS[place]),
    ) ?? LinkPlace.Other
  );
}
