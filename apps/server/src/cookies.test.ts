import { describe, expect, it } from 'vitest';
import { cookieHeader, visitorCookiesOf } from './cookies.ts';

const sentTo = (given: string, url: string) => cookieHeader(visitorCookiesOf(given), new URL(url));

const FAR = 4102444800;
const NICONICO = [
  `domand_bid=spec-bid-0000; Domain=.nicovideo.jp; Path=/; Secure; Expires=${String(FAR)}`,
  `nicosid=spec-sid.0000; Domain=.nicovideo.jp; Path=/; Expires=${String(FAR)}.25`,
].join('; ');

describe('the cookies yt-dlp names for a format', () => {
  it('reads each with what says where it goes', () => {
    expect(visitorCookiesOf(NICONICO)).toEqual([
      {
        name: 'domand_bid',
        value: 'spec-bid-0000',
        domain: '.nicovideo.jp',
        path: '/',
        secure: true,
        hostOnly: false,
        expires: FAR,
      },
      {
        name: 'nicosid',
        value: 'spec-sid.0000',
        domain: '.nicovideo.jp',
        path: '/',
        secure: false,
        hostOnly: false,
        expires: FAR + 0.25,
      },
    ]);
  });

  it.each([
    ['a number', 7],
    ['nothing', undefined],
    ['an empty text', ''],
    ['no Domain', 'a=spec-0000; Path=/'],
    ['no Path', 'a=spec-0000; Domain=.media.example'],
    ['a raw line break', 'a=spec\r\nx-spec: 0000; Domain=.media.example; Path=/'],
    ['no value', 'a; Domain=.media.example; Path=/'],
    ['no name', '=spec-0000; Domain=.media.example; Path=/'],
    ['an Expires that is no number', 'a=spec-0000; Domain=.media.example; Path=/; Expires=soon'],
  ])('reads none from %s', (_what, given) => {
    expect(visitorCookiesOf(given)).toEqual([]);
  });

  it.each([
    ['"YWJj=="', 'YWJj=='],
    ['"a/b"', 'a/b'],
    ['"1\\0542"', '1,2'],
    ['"\\"q\\""', '"q"'],
    ['"a\\\\b"', 'a\\b'],
    ['"\\351"', '\xe9'],
  ])('sends %s as the site set it', (written, set) => {
    const given = `a=${written}; Domain=.media.example; Path=/`;
    expect(sentTo(given, 'https://media.example/x')).toBe(`a=${set}`);
  });

  it.each(['"x\\012y"', '"a\\073b"', '"x\\177y"'])('drops alone a value written %s', (written) => {
    const given = [
      `bad=${written}; Domain=.media.example; Path=/`,
      'good=spec-0000; Domain=.media.example; Path=/',
    ].join('; ');
    expect(sentTo(given, 'https://media.example/x')).toBe('good=spec-0000');
  });

  it('keeps names a site writes in letters of its own', () => {
    const given = ['s[a]', 'b:c']
      .map((name) => `${name}=spec-0000; Domain=.media.example; Path=/`)
      .join('; ');
    expect(sentTo(given, 'https://media.example/x')).toBe('s[a]=spec-0000; b:c=spec-0000');
  });

  it('never lets a cookie called Domain widen another', () => {
    const given = [
      'a=spec-0000; Domain=media.example; Path=/',
      'Domain=.example; Domain=media.example; Path=/',
    ].join('; ');
    expect(sentTo(given, 'https://media.example/x')).toBe('a=spec-0000; Domain=.example');
    expect(sentTo(given, 'https://other.example/x')).toBe('');
  });
});

describe('the cookies sent to an address', () => {
  it('sends them to a host under the domain', () => {
    expect(sentTo(NICONICO, 'https://delivery.domand.nicovideo.jp/x')).toBe(
      'domand_bid=spec-bid-0000; nicosid=spec-sid.0000',
    );
  });

  it('leaves out one that is Secure over http', () => {
    expect(sentTo(NICONICO, 'http://delivery.domand.nicovideo.jp/x')).toBe('nicosid=spec-sid.0000');
  });

  it('sends none to a domain that only ends in the same letters', () => {
    expect(sentTo(NICONICO, 'https://evilnicovideo.jp/')).toBe('');
  });

  it.each([
    ['/v', true],
    ['/v/one', true],
    ['/vv', false],
    ['/', false],
  ])('for the path /v, asks %s with it: %s', (path, isSent) => {
    const given = 'a=spec-0000; Domain=.media.example; Path=/v';
    expect(sentTo(given, `https://media.example${path}`)).toBe(isSent ? 'a=spec-0000' : '');
  });

  it('leaves out one past its Expires', () => {
    const given = 'a=spec-0000; Domain=.media.example; Path=/; Expires=1000000000';
    expect(visitorCookiesOf(given)).toHaveLength(1);
    expect(sentTo(given, 'https://media.example/x')).toBe('');
  });

  it.each([
    ['media.example', 'https://media.example/x', true],
    ['media.example', 'https://cdn.media.example/x', false],
    ['.media.example', 'https://media.example/x', true],
    ['.media.example', 'https://cdn.media.example/x', true],
    ['.Media.Example', 'https://cdn.media.example/x', true],
  ])('of the domain %s, asks %s with it: %s', (domain, url, isSent) => {
    expect(sentTo(`a=spec-0000; Domain=${domain}; Path=/`, url)).toBe(isSent ? 'a=spec-0000' : '');
  });
});
