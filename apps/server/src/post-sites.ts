// The sites whose post may be a picture, as data (#451): yt-dlp gives such a post no format and
// its picture as thumbnails, when it is told to ignore that no format was found. Only these sites
// are told so — told to every site, the option turns a refusal into a warning, which Scia does not
// read — and only their reader's thumbnails are ever taken as the post itself.
interface PostSite {
  // The host of its pages, or a name under it.
  readonly host: string;
  // The name yt-dlp gives its reader (`extractor_key`).
  readonly reader: string;
  // The path of a post that can only be a video: given with no format, it is a video given
  // without it, and its thumbnail a cover, never taken for it.
  readonly video: RegExp;
}

const POST_SITES: readonly PostSite[] = [
  { host: 'instagram.com', reader: 'Instagram', video: /^\/([\w.]+\/)?(reels?|tv)\// },
];

function siteOf(url: string): { site: PostSite; address: URL } | undefined {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return undefined;
  }
  const host = address.hostname.toLowerCase();
  const site = POST_SITES.find((each) => host === each.host || host.endsWith(`.${each.host}`));
  return site === undefined ? undefined : { site, address };
}

export function isPostSite(url: string): boolean {
  return siteOf(url) !== undefined;
}

// A post its address says is a video's: a reel.
export function isVideoPost(url: string): boolean {
  const found = siteOf(url);
  return found?.site.video.test(found.address.pathname) === true;
}

export function isPostReader(reader: string | undefined): boolean {
  return POST_SITES.some((site) => site.reader === reader);
}
