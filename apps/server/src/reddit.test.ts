import { describe, expect, it } from 'vitest';
import { redditImageOf } from './reddit.ts';

const shown = (image: string, site = 'www.reddit.com') =>
  `https://${site}/media?url=${encodeURIComponent(image)}`;

describe('redditImageOf', () => {
  it.each([
    'https://i.redd.it/fuk9e4atyiai1.jpeg',
    'https://external-preview.redd.it/a-name.png?auto=webp&s=0a1b2c',
    // Signed: a parameter lost is an image refused.
    'https://preview.redd.it/a-title-v0-fuk9e4atyiai1.jpeg?width=640&crop=smart&auto=webp&s=0a1b2c',
  ])('gives the address of %s from the page that shows it', (image) => {
    expect(redditImageOf(shown(image))).toBe(image);
  });

  it.each(['reddit.com', 'old.reddit.com', 'sh.reddit.com'])('reads the page on %s', (site) => {
    const image = 'https://i.redd.it/fuk9e4atyiai1.jpeg';
    expect(redditImageOf(shown(image, site))).toBe(image);
  });

  it.each([
    ['an image itself', 'https://i.redd.it/fuk9e4atyiai1.jpeg'],
    ['a post', 'https://www.reddit.com/r/trains/comments/abc123/a_title/'],
    ['a page with no address', 'https://www.reddit.com/media'],
    ['a page with an empty address', 'https://www.reddit.com/media?url='],
    ['a page with what is no address', 'https://www.reddit.com/media?url=fuk9e4atyiai1.jpeg'],
    ['another host’s file', shown('https://files.example/fuk9e4atyiai1.jpeg')],
    ['a host named to look like Reddit’s', shown('https://i.redd.it.example/a.jpeg')],
    ['an address that is not https', shown('http://i.redd.it/a.jpeg')],
    ['a program’s own address', shown('file:///i.redd.it/a.jpeg')],
    ['a site named to look like Reddit', shown('https://i.redd.it/a.jpeg', 'notreddit.com')],
    ['what is no address', 'reddit'],
  ])('leaves %s as it is', (_what, link) => {
    expect(redditImageOf(link)).toBeUndefined();
  });
});
