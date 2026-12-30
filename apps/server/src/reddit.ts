const IMAGE_HOSTS: ReadonlySet<string> = new Set([
  'https://i.redd.it',
  'https://preview.redd.it',
  'https://external-preview.redd.it',
]);

// The address of the image a page of Reddit shows: Reddit sends a browser that opens the image to
// that page, whose link holds it, and gives the image to a program (#895). Undefined for any other
// link, one that holds another host's address among them.
export function redditImageOf(link: string): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const { hostname, pathname, searchParams } = new URL(link);
  if (!/(?:^|\.)reddit\.com$/.test(hostname) || !/^\/media\/?$/.test(pathname)) return undefined;
  const image = searchParams.get('url') ?? '';
  return URL.canParse(image) && IMAGE_HOSTS.has(new URL(image).origin) ? image : undefined;
}
