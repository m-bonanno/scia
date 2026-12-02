// The sites whose post may be a picture, as data (#451): yt-dlp gives such a post no format and
// its picture as thumbnails, when it is told to ignore that no format was found. Only these sites
// are told so — told to every site, the option turns a refusal into a warning, which Scia does not
// read — and only their reader's thumbnails are ever taken as the post itself.
interface PostSite {
  // The host of its pages, or a name under it.
  readonly host: string;
  // The name yt-dlp gives its reader (`extractor_key`).
  readonly reader: string;
}

const POST_SITES: readonly PostSite[] = [{ host: 'instagram.com', reader: 'Instagram' }];

export function isPostSite(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return POST_SITES.some((site) => host === site.host || host.endsWith(`.${site.host}`));
}

export function isPostReader(reader: string | undefined): boolean {
  return POST_SITES.some((site) => site.reader === reader);
}
