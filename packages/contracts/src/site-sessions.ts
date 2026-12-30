// The sites whose session the browser extension may hand to Scia (docs/adr/0034), as data. No Zod
// here: the extension bundles this file.
export const SiteId = {
  Instagram: 'instagram',
  TikTok: 'tiktok',
  Facebook: 'facebook',
  X: 'x',
} as const;
export type SiteId = (typeof SiteId)[keyof typeof SiteId];

export function isSiteId(value: unknown): value is SiteId {
  return Object.values(SiteId).some((id) => id === value);
}

export const SITE_NAME: Readonly<Record<SiteId, string>> = {
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  x: 'X',
};

interface SiteHosts {
  // The hosts whose cookies are the site's session, each with the names under it.
  readonly own: readonly string[];
  // Those that only lead to it: its short links.
  readonly short: readonly string[];
}

const SITE_HOSTS: Readonly<Record<SiteId, SiteHosts>> = {
  instagram: { own: ['instagram.com'], short: ['instagr.am'] },
  tiktok: { own: ['tiktok.com'], short: [] },
  facebook: { own: ['facebook.com'], short: ['fb.watch', 'fb.com'] },
  x: { own: ['x.com', 'twitter.com'], short: [] },
};

export function isUnder(host: string, hosts: readonly string[]): boolean {
  return hosts.some((each) => host === each || host.endsWith(`.${each}`));
}

export function siteOfLink(link: string): SiteId | undefined {
  if (!URL.canParse(link)) return undefined;
  const { protocol, hostname } = new URL(link);
  if (protocol !== 'https:' && protocol !== 'http:') return undefined;
  return Object.values(SiteId).find((id) => isUnder(hostname, linkHostsOf(id)));
}

// The hosts a session's cookies are asked for, each with the names under it.
export function cookieHostsOf(site: SiteId): readonly string[] {
  return SITE_HOSTS[site].own;
}

// Those its links are written with, the short ones too, each with the names under it.
export function linkHostsOf(site: SiteId): readonly string[] {
  return [...SITE_HOSTS[site].own, ...SITE_HOSTS[site].short];
}

// Whether a cookie of this domain, as a browser writes it, is of the site's own hosts.
export function isOfSite(site: SiteId, cookieDomain: string): boolean {
  return isUnder(cookieDomain.replace(/^\./, ''), SITE_HOSTS[site].own);
}

// Why a session is sent: the person pressed, or a link they sent brings it up to date.
export const SessionIntent = { Press: 'press', Renew: 'renew' } as const;
export type SessionIntent = (typeof SessionIntent)[keyof typeof SessionIntent];
