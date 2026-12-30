import { describe, expect, it } from 'vitest';
import { folderNameOf } from './page-folder.ts';

describe('the folder a page gives its files (#940)', () => {
  it.each([
    ['A trip to the lake', 'https://a.test/page'],
    ['photo.jpg (600×400)', 'https://a.test/photo.jpg'],
    ['What: a title?', 'https://a.test/'],
    ['100% of it', 'https://a.test/100%'],
    ['example.com', 'https://example.com/other'],
    ['https://other.test/page', 'https://a.test/page'],
  ])('is named by the title: %s', (title, address) => {
    expect(folderNameOf(title, address)).toBe(title);
  });

  it('is named by the title without the spaces around it', () => {
    expect(folderNameOf('  A trip \n', 'https://a.test/page')).toBe('A trip');
  });

  // As Chromium gives the title of a page that has none: its address, partly decoded.
  it.each([
    ['localhost:62204/a b/café?t=1', 'http://localhost:62204/a%20b/caf%C3%A9?t=1', 'localhost'],
    ['localhost:62204', 'http://localhost:62204/', 'localhost'],
    ['a.test/x%2Fy%25z?q=a b#frag', 'https://a.test/x%2Fy%25z?q=a%20b#frag', 'a.test'],
    ['a.test/x', 'https://a.test/x#part', 'a.test'],
    ['a.test/100%?q=%E0%A4', 'https://a.test/100%?q=%E0%A4', 'a.test'],
    ['https://a.test/page', 'https://a.test/page', 'a.test'],
    ['münchen.de/x', 'https://xn--mnchen-3ya.de/x', 'xn--mnchen-3ya.de'],
  ])('is named by the host where the title is the address: %s', (title, address, host) => {
    expect(folderNameOf(title, address)).toBe(host);
  });

  it.each([undefined, '', '  '])('is named by the host where there is no title: %j', (title) => {
    expect(folderNameOf(title, 'https://a.test:8443/page')).toBe('a.test');
  });

  it('has no name where nothing gives one', () => {
    expect(folderNameOf(undefined, undefined)).toBeUndefined();
    expect(folderNameOf(' ', 'not an address')).toBeUndefined();
    expect(folderNameOf('A title', undefined)).toBe('A title');
  });
});
