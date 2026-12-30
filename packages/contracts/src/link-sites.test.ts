import { describe, expect, it } from 'vitest';
import { BUNKR_DOMAINS, LINK_PLACE_NAME, LinkPlace, LinkSite, placeOfLink } from './link-sites.ts';

describe('placeOfLink (#900)', () => {
  it.each([
    ['https://www.reddit.com/r/videos/comments/1abc/title/', LinkPlace.Reddit],
    ['https://i.redd.it/abc.jpeg', LinkPlace.Reddit],
    ['https://v.redd.it/abc', LinkPlace.Reddit],
    ['https://external-preview.redditmedia.com/abc.png', LinkPlace.Reddit],
    ['https://www.instagram.com/reel/abc/', LinkPlace.Instagram],
    ['https://instagr.am/p/abc', LinkPlace.Instagram],
    ['https://scontent-mxp1-1.cdninstagram.com/v/abc.jpg', LinkPlace.Instagram],
    ['https://instagram.fmxp1-1.fna.fbcdn.net/v/abc.mp4', LinkPlace.Instagram],
    ['https://www.linkedin.com/posts/someone_abc', LinkPlace.LinkedIn],
    ['https://dms.licdn.com/playlist/abc', LinkPlace.LinkedIn],
    ['https://www.tiktok.com/@someone/video/1', LinkPlace.TikTok],
    ['https://vm.tiktok.com/abc/', LinkPlace.TikTok],
    ['https://v16.tiktokcdn.com/abc', LinkPlace.TikTok],
    ['https://v16m.tiktokcdn-us.com/abc', LinkPlace.TikTok],
    ['https://v16m.tiktokcdn-eu.com/abc', LinkPlace.TikTok],
    ['https://api16.tiktokv.com/abc', LinkPlace.TikTok],
    ['https://m.facebook.com/watch/?v=1', LinkPlace.Facebook],
    ['https://fb.watch/abc/', LinkPlace.Facebook],
    ['https://video.fmxp1-1.fna.fbcdn.net/v/abc.mp4', LinkPlace.Facebook],
    ['https://X.com/someone/status/1', LinkPlace.X],
    ['https://twitter.com/someone/status/1', LinkPlace.X],
    ['https://video.twimg.com/abc.mp4', LinkPlace.X],
    ['https://www.youtube.com/watch?v=1', LinkPlace.YouTube],
    ['https://youtu.be/abc', LinkPlace.YouTube],
    ['https://www.youtube-nocookie.com/embed/abc', LinkPlace.YouTube],
    ['https://rr1---sn-abc.googlevideo.com/videoplayback', LinkPlace.YouTube],
    ['https://i.ytimg.com/vi/abc/hq.jpg', LinkPlace.YouTube],
    ['https://vimeo.com/1', LinkPlace.Vimeo],
    ['https://vimeopro.com/someone/film/video/1', LinkPlace.Vimeo],
    ['https://i.vimeocdn.com/video/1.jpg', LinkPlace.Vimeo],
    ['https://www.pornhub.com/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://pornhub.net/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://www.pornhub.org/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://www.pornhubpremium.com/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://pornhubpremium.net/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://pornhubpremium.org/view_video.php?viewkey=1', LinkPlace.Pornhub],
    ['https://ev.phncdn.com/abc.mp4', LinkPlace.Pornhub],
    ['https://drive.google.com/file/d/abc/view', LinkPlace.GoogleDrive],
    ['https://drive.usercontent.google.com/download?id=abc', LinkPlace.GoogleDrive],
    ['https://docs.google.com/document/d/abc', LinkPlace.GoogleDrive],
    ['https://github.com/someone/thing/releases/download/v1/a.zip', LinkPlace.GitHub],
    ['https://objects.githubusercontent.com/abc', LinkPlace.GitHub],
    ['https://mega.nz/file/abc#key', LinkPlace.Mega],
    ['https://mega.co.nz/#!abc', LinkPlace.Mega],
    ['https://www.dropbox.com/scl/fi/abc/a.zip', LinkPlace.Dropbox],
    ['https://uc1.dl.dropboxusercontent.com/abc', LinkPlace.Dropbox],
    ['https://db.tt/abc', LinkPlace.Dropbox],
    ['https://www.mediafire.com/file/abc/a.zip/file', LinkPlace.MediaFire],
    ['https://download1.mediafire.com/abc/a.zip', LinkPlace.MediaFire],
    ['https://cdn.bunkr.cr/abc.mp4', LinkPlace.Bunkr],
    ['https://alldebrid.com/f/abc', LinkPlace.AllDebrid],
    ['https://redirect.alldebrid.com/abc', LinkPlace.AllDebrid],
  ])('%s is under %s', (link, place) => {
    expect(placeOfLink(link)).toBe(place);
  });

  it('puts every domain Bunkr has used under Bunkr', () => {
    expect(
      BUNKR_DOMAINS.filter((domain) => placeOfLink(`https://${domain}/a/abc`) !== 'bunkr'),
    ).toEqual([]);
  });

  it.each([
    'https://notreddit.com/a',
    'https://reddit.com.example/a',
    'https://example.com/?from=https://reddit.com/',
    'https://t.co/abc',
    'https://lnkd.in/abc',
    'https://i.imgur.com/abc.jpeg',
    'https://bit.ly/abc',
    'https://www.google.com/search?q=a',
    // A file server of Bunkr's outside its domains.
    'https://kebab.scdn.st/abc.mp4',
    'https://instagram.fbcdn.net.example/a',
    'ftp://reddit.com/a',
    'magnet:?xt=urn:btih:842783e3005495d5d1637f5364b59343c7844707',
    'not a link',
  ])('%s is under "Other"', (link) => {
    expect(placeOfLink(link)).toBe(LinkPlace.Other);
  });
});

it('names every place, the sites first and in their order', () => {
  expect(Object.values(LinkPlace).map((place) => LINK_PLACE_NAME[place])).toEqual([
    'Reddit',
    'Instagram',
    'LinkedIn',
    'TikTok',
    'Facebook',
    'X',
    'YouTube',
    'Vimeo',
    'Pornhub',
    'Google Drive',
    'GitHub',
    'MEGA',
    'Dropbox',
    'MediaFire',
    'Bunkr',
    'AllDebrid',
    'Other',
  ]);
  expect(Object.values(LinkSite)).toHaveLength(15);
});
