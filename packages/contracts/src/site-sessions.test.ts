import { describe, expect, it } from 'vitest';
import { isOfSite, SITE_NAME, SiteId, siteOfLink } from './site-sessions.ts';

describe('siteOfLink', () => {
  it.each([
    ['https://www.instagram.com/p/abc/', SiteId.Instagram],
    ['https://instagram.com/stories/someone/1/', SiteId.Instagram],
    ['https://instagr.am/p/abc', SiteId.Instagram],
    ['https://www.tiktok.com/@someone/video/1', SiteId.TikTok],
    ['https://vm.tiktok.com/abc/', SiteId.TikTok],
    ['https://m.facebook.com/watch/?v=1', SiteId.Facebook],
    ['https://fb.watch/abc/', SiteId.Facebook],
    ['https://X.com/someone/status/1', SiteId.X],
    ['https://twitter.com/someone/status/1', SiteId.X],
  ])('%s is of %s', (link, site) => {
    expect(siteOfLink(link)).toBe(site);
  });

  it.each([
    'https://www.youtube.com/watch?v=1',
    'https://instagram.com.example/p/1',
    'https://notinstagram.com/p/1',
    'https://example.com/?u=https://x.com/',
    'https://netflix.com/',
    'ftp://x.com/a',
    'not a link',
  ])('%s is of none', (link) => {
    expect(siteOfLink(link)).toBeUndefined();
  });
});

describe('isOfSite', () => {
  it('takes a cookie of the site’s own hosts, and of no other', () => {
    expect(isOfSite(SiteId.Instagram, '.instagram.com')).toBe(true);
    expect(isOfSite(SiteId.Instagram, 'www.instagram.com')).toBe(true);
    expect(isOfSite(SiteId.X, '.twitter.com')).toBe(true);
    expect(isOfSite(SiteId.Instagram, '.facebook.com')).toBe(false);
    expect(isOfSite(SiteId.Instagram, '.com')).toBe(false);
    expect(isOfSite(SiteId.X, 'netflix.com')).toBe(false);
  });
});

it('names every site', () => {
  expect(Object.values(SiteId).map((id) => SITE_NAME[id])).toEqual([
    'Instagram',
    'TikTok',
    'Facebook',
    'X',
  ]);
});
