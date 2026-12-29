// The sites whose downloads stay with the browser, as the person writes them: a name, or an address
// copied whole.
export function siteOf(written: string): string | undefined {
  const text = written.trim();
  if (text === '') return undefined;
  try {
    const { hostname } = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return hostname.startsWith('www.') ? hostname.slice('www.'.length) : hostname;
  } catch {
    return undefined;
  }
}

export function sitesOf(text: string): string[] {
  return [...new Set(text.split(/[\s,]/).map(siteOf))].filter((site) => site !== undefined);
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
