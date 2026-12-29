// The sites whose downloads stay with the browser, as the person writes them: a name, or an address
// copied whole, or with the mark other lists ask for the sites under it (`*.example.com`).
const SITE = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/;
export function siteOf(written: string): string | undefined {
  const text = written.trim().replace(/^\*?\./, '');
  if (text === '') return undefined;
  try {
    const { hostname } = new URL(text.includes('://') ? text : `https://${text}`);
    const site = hostname.startsWith('www.') ? hostname.slice('www.'.length) : hostname;
    return SITE.test(site) ? site : undefined;
  } catch {
    return undefined;
  }
}

export function sitesOf(text: string): string[] {
  return [...new Set(text.split(/[\s,;]/).map(siteOf))].filter((site) => site !== undefined);
}

// Whether one of the addresses is of one of the sites, or of a site under it.
export function isOfSites(
  addresses: readonly (string | undefined)[],
  sites: readonly string[],
): boolean {
  return addresses.some((address) => {
    const host = siteOf(address ?? '');
    return host !== undefined && sites.some((site) => host === site || host.endsWith(`.${site}`));
  });
}
