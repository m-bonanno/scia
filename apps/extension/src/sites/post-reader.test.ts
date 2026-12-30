// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import manifest from '../../static/manifest.json' with { type: 'json' };
import { POSTS_HERE } from '../ask-page.ts';
import { believed, listsFiles, postAt, postOf, POSTS_MOST, READERS, readerOf } from '../posts.ts';

const IG = 'https://www.instagram.com';
const face = '<img src="https://cdn.test/face.jpg" width="32" height="32">';
const photo = (name: string) => `<img src="https://cdn.test/${name}.jpg" width="470" height="470">`;

function postsAt(address: string, body: string) {
  document.body.innerHTML = body;
  return readerOf(address)!.postsIn(document);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the posts of a feed (#687)', () => {
  it('names a post of Instagram after who posted it and the start of what it says', () => {
    const posts = postsAt(
      `${IG}/`,
      `<article><a href="${IG}/lake.house/">${face}</a>
          <span><a href="${IG}/lake.house/">lake.house<svg><title>Verified</title></svg></a></span>
          <a href="${IG}/p/one/">4d</a>${photo('one')}
          <p>Liked by <a href="${IG}/a.friend/">a.friend</a> and 12 others</p>
          <div><span><a href="${IG}/lake.house/">lake.house</a></span>
            <span>The lake at <a href="${IG}/explore/tags/dawn/">#dawn</a> ... <b>more</b></span></div></article>
        <article><a href="${IG}/quiet/">quiet</a><a href="${IG}/reel/two/">2d</a><video></video>
          <p>Liked by <a href="${IG}/a.friend/">a.friend</a></p></article>`,
    );

    expect(posts).toEqual([
      {
        link: `${IG}/p/one`,
        title: 'lake.house · The lake at #dawn…',
        video: false,
        picture: 'https://cdn.test/one.jpg',
      },
      { link: `${IG}/reel/two`, title: 'quiet', video: true, picture: undefined },
    ]);
  });

  it('lists the posts on the screen first, each once, and nothing it could not send', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return new DOMRect(0, this.id === 'seen' ? 10 : -900, 400, 500);
    });
    const post = (name: string, id = '') =>
      `<article id="${id}"><a href="${IG}/p/${name}/">1d</a>${photo(name)}</article>`;
    const posts = postsAt(
      `${IG}/`,
      `${post('above')}${post('here', 'seen')}${post('above')}
        <article><a href="${IG}/shop/">Sponsored</a>${photo('ad')}</article>
        <article><a href="${IG}/p/words/">1d</a>${face}</article>`,
    );

    expect(posts.map(({ link }) => link)).toEqual([`${IG}/p/here`, `${IG}/p/above`]);
    expect(posts[0]?.title).toBe('A post of Instagram');
  });

  it('calls a post of Reddit by its title, and sends a video as the post and a picture as its file', () => {
    const post = (type: string, id: string, content: string, inside = '') =>
      `<shreddit-post post-type="${type}" post-title="A ${type}" author="someone"
        permalink="/r/trains/comments/${id}/a_title/" content-href="${content}">${inside}</shreddit-post>`;
    const posts = postsAt(
      'https://www.reddit.com/',
      `<base href="https://www.reddit.com/">
        ${post('video', 'v1', 'https://v.redd.it/abc', '<shreddit-player poster="https://cdn.test/v.jpg"></shreddit-player>')}
        ${post('image', 'i1', 'https://i.redd.it/abc.jpeg', photo('i'))}
        ${post('text', 't1', 'https://www.reddit.com/r/trains/comments/t1/a_title/', photo('no'))}
        ${post('gallery', 'g1', 'https://www.reddit.com/gallery/g1', photo('no'))}`,
    );

    expect(posts).toEqual([
      {
        link: 'https://www.reddit.com/r/trains/comments/v1',
        title: 'A video',
        video: true,
        picture: 'https://cdn.test/v.jpg',
      },
      {
        link: 'https://i.redd.it/abc.jpeg',
        title: 'A image',
        video: false,
        picture: 'https://cdn.test/i.jpg',
      },
    ]);
  });

  it('finds the post of Reddit under the pointer, inside the player it draws apart', () => {
    document.body.innerHTML = `<shreddit-post post-type="video" permalink="https://www.reddit.com/r/a/comments/v1/t/"
        content-href="https://v.redd.it/abc"><div id="player"></div></shreddit-post>`;
    const inside = document.createElement('video');
    document.getElementById('player')!.attachShadow({ mode: 'open' }).append(inside);

    expect(postAt(inside, 'https://www.reddit.com/')).toBe(
      'https://www.reddit.com/r/a/comments/v1',
    );
  });

  it('reads the feeds of X, Facebook and TikTok', () => {
    const X = 'https://x.com';
    expect(
      postsAt(
        `${X}/home`,
        `<article><a href="${X}/fan">fan reposted</a><div data-testid="User-Name"><a href="${X}/a">Ann</a></div>
          <a href="${X}/a/status/1">1h</a><div data-testid="tweetText">Look</div>${photo('x')}
          <a href="${X}/b/status/2">quoted</a></article>`,
      ),
    ).toMatchObject([{ link: `${X}/a/status/1`, title: 'Ann · Look' }]);

    const FB = 'https://www.facebook.com';
    expect(
      postsAt(
        `${FB}/`,
        `<div aria-posinset="1"><h4><a href="${FB}/ann">Ann</a></h4><a href="${FB}/reel/33">1h</a>
          <div data-ad-preview="message">Look</div><video></video></div>`,
      ),
    ).toMatchObject([{ link: `${FB}/reel/33`, title: 'Ann · Look' }]);

    const TT = 'https://www.tiktok.com';
    expect(
      postsAt(
        `${TT}/foryou`,
        `<div data-e2e="recommend-list-item-container"><a href="${TT}/@ann?lang=en">${face}</a>
          <div id="xgwrapper-0-7300000000000000001"></div><div data-e2e="video-desc">Look</div></div>`,
      ),
    ).toMatchObject([{ link: `${TT}/@ann/video/7300000000000000001`, title: '@ann · Look' }]);
  });
});

describe('what is not of the post itself', () => {
  const FB = 'https://www.facebook.com';
  const X = 'https://x.com';

  it('is never taken for it: a comment, a quoted post, the card of a link', () => {
    const comment = `<div role="article" aria-label="Comment by Bob"><a href="${FB}/ann/posts/36?comment_id=1">1h</a>${photo('sticker')}</div>`;
    const words = (inside: string) =>
      `<div aria-posinset="1"><div role="article"><h4><a href="${FB}/ann">Ann</a></h4><a href="${FB}/ann/posts/36">1h</a>${inside}${comment}</div></div>`;
    expect(postsAt(`${FB}/`, words(''))).toEqual([]);
    expect(
      postsAt(`${FB}/`, words(`<a href="https://l.facebook.com/l.php?u=x">${photo('card')}</a>`)),
    ).toEqual([]);
    expect(postsAt(`${FB}/`, words(photo('own')))).toMatchObject([
      { link: `${FB}/ann/posts/36`, picture: 'https://cdn.test/own.jpg' },
    ]);

    const tweet = (inside: string) =>
      `<article><a href="${X}/a/status/1">1h</a>${inside}</article>`;
    expect(
      postsAt(
        `${X}/home`,
        tweet(
          `<div role="link" tabindex="0"><video poster="https://cdn.test/q.jpg"></video></div>`,
        ) + tweet(`<div data-testid="card.wrapper">${photo('card')}</div>`),
      ),
    ).toEqual([]);
    // Its own photo is in a link of the page, marked as one.
    expect(
      postsAt(
        `${X}/home`,
        tweet(`<a role="link" href="${X}/a/status/1/photo/1">${photo('own')}</a>`),
      ),
    ).toHaveLength(1);
  });

  it('leaves the words of a caption that only looks cut', () => {
    const [post] = postsAt(
      `${IG}/`,
      `<article><a href="${IG}/a/">a</a><a href="${IG}/p/one/">1d</a>${photo('one')}
        <div><a href="${IG}/a/">a</a><span>Wait... what</span></div></article>`,
    );
    expect(post?.title).toBe('a · Wait... what');
  });

  it('does not lose the others for one with an address that is none', () => {
    const post = (id: string, more: string) =>
      `<article><a href="${IG}/p/${id}/">1d</a><video ${more}></video></article>`;
    expect(postsAt(`${IG}/`, post('one', 'poster="https://["') + post('two', ''))).toHaveLength(2);
    expect(
      postsAt(
        'https://www.reddit.com/',
        '<shreddit-post post-type="video" permalink="https://["></shreddit-post>',
      ),
    ).toEqual([]);
  });
});

describe('the sites', () => {
  it('are known by their short links too, and Reddit’s r/live is no live', () => {
    expect(postOf('https://instagr.am/p/x1/')).toBe('https://instagr.am/p/x1');
    expect(postOf('https://i.redd.it.evil.test/a.jpeg')).toBeUndefined();
    expect(postOf('https://fb.com/watch?v=35')).toBe('https://fb.com/watch?v=35');
    expect(listsFiles('https://www.reddit.com/r/live/')).toBe(false);
  });

  // The hosts of a site's pages; its short links only lead to them.
  it('are those the page’s script runs in', () => {
    const [script] = manifest.content_scripts;
    for (const match of script!.matches) {
      const host = match.replace('*://*.', '').replace('/*', '');
      expect(readerOf(`https://www.${host}/`), host).toBeDefined();
    }
    for (const { name, hosts } of READERS) {
      expect(script!.matches, name).toContain(`*://*.${hosts[0] ?? ''}/*`);
    }
  });

  it('answer with their posts when the popup asks', async () => {
    const heard: ((message: unknown, sender: unknown, answer: (said: unknown) => void) => void)[] =
      [];
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: (listener: (typeof heard)[number]) => heard.push(listener) },
      },
    });
    vi.stubGlobal('location', { href: `${IG}/` });
    document.body.innerHTML = `<article><a href="${IG}/p/one/">1d</a>${photo('one')}</article>`;
    await import('../post-under-pointer.ts');
    const answer = vi.fn();
    heard[0]!({ ask: POSTS_HERE, kept: undefined }, undefined, answer);
    vi.unstubAllGlobals();

    expect(answer).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ link: `${IG}/p/one` }),
    ]);
  });
});

describe('what a page says of its posts', () => {
  it('is cut before what Scia takes in one send', () => {
    const many = Array.from({ length: 300 }, (_, at) => ({
      link: `${IG}/p/x${String(at)}`,
      title: 'One',
      video: true,
    }));
    expect(believed(many)).toHaveLength(POSTS_MOST);
    expect(POSTS_MOST).toBeLessThanOrEqual(200);
  });

  it('is taken only for what a post can be', () => {
    const good = { link: `${IG}/p/one`, title: 'One', video: true, picture: 'https://cdn.test/1' };
    expect(
      believed([
        good,
        { ...good, picture: 'http://192.168.1.1/' },
        { ...good, link: 'https://evil.test/p/one' },
        { ...good, title: 3 },
        null,
      ]),
    ).toEqual([good, { ...good, picture: undefined }]);
    expect(believed('posts')).toEqual([]);
  });
});
