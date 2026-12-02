import { describe, expect, it } from 'vitest';
import { isPostReader, isPostSite, isVideoPost } from './post-sites.ts';

describe('the sites whose post may be a picture (#451)', () => {
  it('knows a page of such a site by its host, or a name under it', () => {
    for (const url of [
      'https://www.instagram.com/p/DxAmpleId01/',
      'https://instagram.com/reel/DxAmpleId01/',
      'https://WWW.INSTAGRAM.COM/someone/p/DxAmpleId01/',
    ]) {
      expect(isPostSite(url), url).toBe(true);
    }
  });

  it('never takes a site by a name that only contains its name, or an address that is none', () => {
    for (const url of [
      'https://notinstagram.com/p/DxAmpleId01/',
      'https://instagram.com.example.net/p/DxAmpleId01/',
      'https://site.example/?u=https://www.instagram.com/p/DxAmpleId01/',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'not an address',
    ]) {
      expect(isPostSite(url), url).toBe(false);
    }
  });

  it('knows a post whose address says it is a video', () => {
    for (const url of [
      'https://www.instagram.com/reel/DxAmpleId01/',
      'https://www.instagram.com/reels/DxAmpleId01/',
      'https://www.instagram.com/tv/DxAmpleId01/',
      'https://www.instagram.com/someone/reel/DxAmpleId01/',
    ]) {
      expect(isVideoPost(url), url).toBe(true);
    }
    for (const url of [
      'https://www.instagram.com/p/DxAmpleId01/',
      'https://www.instagram.com/someone/p/DxAmpleId01/',
      'https://site.example/reel/DxAmpleId01/',
      'not an address',
    ]) {
      expect(isVideoPost(url), url).toBe(false);
    }
  });

  it("knows such a site's reader by the name yt-dlp gives it", () => {
    expect(isPostReader('Instagram')).toBe(true);
    expect(isPostReader('Youtube')).toBe(false);
    expect(isPostReader(undefined)).toBe(false);
  });
});
