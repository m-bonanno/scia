// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { listsFiles, ownOf, postAt, postOf } from './posts.ts';

const IG = 'https://www.instagram.com';

describe('postOf', () => {
  it.each([
    [`${IG}/p/DxAb-_1/?img_index=2`, `${IG}/p/DxAb-_1`],
    [`${IG}/some.one/reel/Dx1/`, `${IG}/some.one/reel/Dx1`],
    [`${IG}/reels/Dx1/`, `${IG}/reels/Dx1`],
    [`${IG}/p/Dx1/c/179/`, `${IG}/p/Dx1`],
    [
      'https://www.tiktok.com/@some.one/video/70?lang=it',
      'https://www.tiktok.com/@some.one/video/70',
    ],
    ['https://x.com/a/status/12/photo/1', 'https://x.com/a/status/12'],
    ['https://www.facebook.com/reel/33?s=1', 'https://www.facebook.com/reel/33'],
    [
      'https://www.facebook.com/a/videos/a-title/34/',
      'https://www.facebook.com/a/videos/a-title/34',
    ],
    ['https://www.facebook.com/watch/?v=35&ref=x', 'https://www.facebook.com/watch/?v=35'],
    ['https://x.com/i/web/status/13', 'https://x.com/i/web/status/13'],
    ['https://www.facebook.com/a/posts/pfbid0x?c=1', 'https://www.facebook.com/a/posts/pfbid0x'],
    [
      'https://www.facebook.com/groups/g/posts/36/?c=1',
      'https://www.facebook.com/groups/g/posts/36',
    ],
    [
      'https://www.facebook.com/permalink.php?story_fbid=pfbid0y&id=9&c=1',
      'https://www.facebook.com/permalink.php?story_fbid=pfbid0y&id=9',
    ],
  ])('knows %s', (link, post) => {
    expect(postOf(link)).toBe(post);
  });

  it.each([
    undefined,
    'nothing',
    `${IG}/`,
    `${IG}/someone/`,
    `${IG}/reels/audio/12/`,
    `${IG}/share/p/Dx1/`,
    'https://www.tiktok.com/@a/photo/71',
    'https://www.facebook.com/a/posts/a-title/36',
    'https://www.facebook.com/permalink.php?story_fbid=1',
    'https://x.com/home',
    'https://www.facebook.com/watch/',
    'https://www.instagram.com.evil.test/p/Dx1/',
    'https://a.test/p/Dx1/',
  ])('takes %s for no post', (link) => {
    expect(postOf(link)).toBeUndefined();
  });
});

describe('listsFiles', () => {
  it.each([
    'https://a.test/',
    `${IG}/stories/highlights/12/`,
    `${IG}/someone/live/`,
    'https://www.tiktok.com/@a/live',
    'https://x.com/i/broadcasts/1abc',
    'https://www.facebook.com/stories/12',
    'https://www.linkedin.com/learning/boats/knots',
    'https://www.linkedin.com/video/live/urn:li:ugcPost:7000000000000000001/',
    'https://www.linkedin.com/messaging/thread/2/',
  ])('lists what is played at %s', (address) => {
    expect(listsFiles(address)).toBe(true);
  });

  it.each([
    `${IG}/`,
    `${IG}/stories/someone/12/`,
    `${IG}/someone/`,
    `${IG}/p/Dx1/`,
    'https://x.com/home',
    'https://www.linkedin.com/feed/',
    'https://www.linkedin.com/in/learning/',
    'https://www.linkedin.com/feed/update/urn:li:ugcPost:7000000000000000001',
  ])('lists no pieces at %s', (address) => {
    expect(listsFiles(address)).toBe(false);
  });
});

describe('ownOf', () => {
  it.each([
    [`${IG}/stories/some.one/12/?x=1`, { link: `${IG}/stories/some.one/12`, thing: 'story' }],
    [`${IG}/stories/some.one/`, { link: `${IG}/stories/some.one`, thing: 'stories' }],
    [`${IG}/p/Dx1/?x=1`, { link: `${IG}/p/Dx1`, thing: 'post' }],
    [`${IG}/stories/highlights/12/`, undefined],
    ['https://www.facebook.com/stories/12', undefined],
    [`${IG}/`, undefined],
  ])('of the page at %s', (address, own) => {
    expect(ownOf(address)).toEqual(own);
  });
});

describe('postAt', () => {
  const post = (id: string) =>
    `<article><a href="${IG}/someone/">someone</a><a href="${IG}/p/${id}/">1d</a>
      <div><img><div id="${id}"></div></div><a href="${IG}/p/${id}/c/9/">a comment</a></article>`;
  const at = (id: string, address = `${IG}/`) => postAt(document.getElementById(id)!, address);

  it('finds a story by the address of its page alone, never by a link in a post', () => {
    document.body.innerHTML = '<div id="story"></div>';
    expect(at('story', `${IG}/stories/someone/12/`)).toBe(`${IG}/stories/someone/12`);
    document.body.innerHTML = `<article><a href="${IG}/stories/someone/"><i id="ring"></i></a>
      <a href="${IG}/p/one/">1d</a></article>`;
    expect(at('ring')).toBe(`${IG}/p/one`);
  });

  it('finds in a feed the post the pointer is over, under a layer that hides its photo', () => {
    document.body.innerHTML = `<main>${post('one')}${post('two')}
      <article><a href="${IG}/shop/">Sponsored</a><div id="ad"></div></article><p id="blank"></p></main>`;

    expect(at('one')).toBe(`${IG}/p/one`);
    expect(at('two')).toBe(`${IG}/p/two`);
    expect(at('ad')).toBeUndefined();
    expect(at('blank')).toBeUndefined();
  });

  it('takes a post’s own page for that post, and a post it links to for that one', () => {
    document.body.innerHTML = `<main><div id="photo"></div>
      <a href="${IG}/p/more1/"><div id="more"></div></a><a href="${IG}/p/more2/"></a></main>`;

    expect(at('photo', `${IG}/p/own/`)).toBe(`${IG}/p/own`);
    expect(at('more', `${IG}/p/own/`)).toBe(`${IG}/p/more1`);
  });

  it('takes a reply for the reply, on the page of another, not for the post it quotes', () => {
    const X = 'https://x.com/a/status';
    document.body.innerHTML = `<article><a href="${X}/1">1h</a></article>
      <article><a href="${X}/2">1m</a><div id="reply"></div>
        <a href="${X}/3/photo/1"></a></article>`;

    expect(at('reply', `${X}/1`)).toBe(`${X}/2`);
  });
});
