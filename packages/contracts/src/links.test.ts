import { describe, expect, it } from 'vitest';
import { extractLinks, extractMagnets, isCutAtSpace, magnetUri } from './links.ts';

// A text a site or a paste hands over (#383). Read again from each mark of the run, it takes
// seconds; read once, a few milliseconds.
const LONG_RUN = 100_000;
const BOUND_MS = 1000;

describe('extractLinks', () => {
  it('finds every address in a pasted text, once each', () => {
    const text = `Here are the files:
      https://example.com/a.zip
      http://example.org/b.mkv?x=1&y=2 and again https://example.com/a.zip`;
    expect(extractLinks(text)).toEqual([
      'https://example.com/a.zip',
      'http://example.org/b.mkv?x=1&y=2',
    ]);
  });

  it('leaves out the punctuation of the sentence around a link', () => {
    expect(extractLinks('Get it (https://example.com/a.zip), then tell me.')).toEqual([
      'https://example.com/a.zip',
    ]);
  });

  it('leaves out each mark that can end a sentence around a link', () => {
    for (const mark of ['.', ',', ';', ':', '!', '?', ')', ']', '}']) {
      expect(extractLinks(`see https://example.com/a.zip${mark}`), mark).toEqual([
        'https://example.com/a.zip',
      ]);
    }
  });

  it('keeps a bracket opened inside the link, and leaves out the one around it', () => {
    const page = 'https://example.com/wiki/Mercury_(planet)';
    for (const text of [page, `${page}.`, `(see ${page})`, `(${page}), and`, `[a](${page})`]) {
      expect(extractLinks(text), text).toEqual([page]);
    }
    expect(extractLinks('https://example.com/a[1].zip https://example.com/b_{2}')).toEqual([
      'https://example.com/a[1].zip',
      'https://example.com/b_{2}',
    ]);
    expect(extractLinks('https://example.com/a)(')).toEqual(['https://example.com/a)(']);
  });

  it('ends a link at the marks that end a sentence in Japanese, Chinese and Arabic', () => {
    for (const mark of [
      '\u3002',
      '\u3001',
      '\uff0c',
      '\u300d',
      '\u300f',
      '\u3011',
      '\u060c',
      '\u061b',
      '\u061f',
      '\uff09',
      '\uff01',
      '\uff1f',
    ]) {
      expect(extractLinks(`https://example.com/a.zip${mark}\u4e0b`), mark).toEqual([
        'https://example.com/a.zip',
      ]);
    }
  });

  it('keeps those marks in an address written in those letters, but at its end', () => {
    const title = 'https://zh.wikipedia.org/wiki/\u4f60\u597d\uff0c\u674e\u7115\u82f1';
    const film = 'https://example.com/film\uff08\u4e0a\uff09';
    expect(extractLinks(title)).toEqual([title]);
    expect(extractLinks(title + '\u3002')).toEqual([title]);
    expect(extractLinks(film)).toEqual([film]);
    expect(extractLinks('\uff08https://example.com/a.zip\uff09')).toEqual([
      'https://example.com/a.zip',
    ]);
  });

  it('finds each of two links with nothing but a mark between them (#855)', () => {
    const [first, second] = ['https://a.example/x.zip', 'http://b.example/y.zip'];
    for (const between of ['', ',', ';', '|', '.', ')', ']', '**', '\u200b']) {
      expect(extractLinks(`${first}${between}${second}`), between).toEqual([first, second]);
    }
    expect(extractLinks(`${first}HTTPS://c.example/`)).toEqual([first, 'HTTPS://c.example/']);
  });

  it('finds each of the links of a list written with quotes, or with Chinese marks', () => {
    const [first, second] = ['https://a.example/x.zip', 'https://b.example/y.zip'];
    for (const text of [
      `\u201c${first}\u201d,\u201c${second}\u201d`,
      `\u201c${first}\u201d\u201c${second}\u201d`,
      `\u00ab${first}\u00bb,\u00ab${second}\u00bb`,
      `${first}\uff0c${second}`,
      `${first}\u3001${second}`,
      `${first}\uff1b${second}`,
    ]) {
      expect(extractLinks(text), text).toEqual([first, second]);
    }
    expect(extractLinks(`\u201c${first}\u201d\uff0c\u7136\u540e`)).toEqual([first]);
  });

  it('keeps whole an address that holds another', () => {
    for (const link of [
      'https://web.example/save/2026/https://a.example/x.zip',
      'https://proxy.example/https://a.example/x.zip',
      'https://a.example/go?url=https://b.example/y.zip',
      'https://a.example/go?https://b.example/y.zip',
      'https://a.example/go?url%3Dhttps://b.example/y.zip',
      'https://a.example/go#https://b.example/y.zip',
      'https://a.example/go?urls=https://a.example/x.zip,https://b.example/y.zip',
      'https://a.example/go?urls=https://a.example/x.zip|https://b.example/y.zip',
    ]) {
      expect(extractLinks(link), link).toEqual([link]);
    }
  });

  it('leaves out what a chat, a document or a page puts around a link (#855)', () => {
    const link = 'https://a.example/x.zip';
    for (const text of [
      `\u201c${link}\u201d`,
      `\u2018${link}\u2019`,
      `\u201e${link}\u201c`,
      `\u00ab${link}\u00bb`,
      `\u2039${link}\u203a`,
      `**${link}**`,
      `||${link}||`,
      `${link}\u200b`,
      `\ufeff${link}\u200e`,
      `\u2068${link}\u2069`,
      `\u202b${link}\u202c`,
      'https://a.exam\u200bple/x\u200b.zip',
    ]) {
      expect(extractLinks(text), JSON.stringify(text)).toEqual([link]);
    }
    // What an address opens inside it closes there.
    for (const title of [
      'https://fr.example/wiki/L\u2019\u00e9t\u00e9*2',
      'https://ru.example/wiki/\u041a\u0440\u0435\u0439\u0441\u0435\u0440_\u00ab\u0410\u0432\u0440\u043e\u0440\u0430\u00bb',
      'https://de.example/wiki/\u201eHeute\u201c',
      'https://zh.example/wiki/\u201c\u4e5d\u4e00\u516b\u201d',
    ]) {
      expect(extractLinks(title), title).toEqual([title]);
    }
  });

  it('finds nothing in what is not a link', () => {
    expect(extractLinks('ftp://example.com/a.zip, file:///c:/x, hello')).toEqual([]);
    expect(extractLinks('')).toEqual([]);
  });

  it('reads a long run of punctuation inside a link once, not again from each of its marks', () => {
    const link = `https://example.com/${'!'.repeat(LONG_RUN)}x`;
    const started = Date.now();
    expect(extractLinks(link)).toEqual([link]);
    expect(extractLinks(`https://example.com/a${')'.repeat(LONG_RUN)}`)).toEqual([
      'https://example.com/a',
    ]);
    expect(Date.now() - started).toBeLessThan(BOUND_MS);
  });
});

describe('isCutAtSpace', () => {
  it('says so of one link whose file name goes on after a space', () => {
    expect(isCutAtSpace('https://example.com/a/annual report 2026.pdf')).toBe(true);
    expect(isCutAtSpace('  https://example.com/My film.mkv\n')).toBe(true);
  });

  it('knows a file by any extension, and a space by any of its kinds', () => {
    for (const rest of [
      ' film.srt',
      ' 2026.csv',
      ' set.7z.001',
      '\tb.pdf',
      '\u00a0b.pdf',
      '  b.pdf',
    ]) {
      expect(isCutAtSpace('https://example.com/a' + rest), rest).toBe(true);
    }
  });

  it('reads each line by itself', () => {
    expect(isCutAtSpace('https://example.com/a.zip\nhttps://example.com/one two.pdf')).toBe(true);
    expect(isCutAtSpace('https://example.com/a\nb.pdf')).toBe(false);
  });

  it('reads a long line once', () => {
    const started = Date.now();
    isCutAtSpace('https://example.com/a' + ' '.repeat(LONG_RUN) + '.'.repeat(LONG_RUN) + '!');
    expect(Date.now() - started).toBeLessThan(BOUND_MS);
  });

  it.each([
    ['a link alone', 'https://example.com/report.pdf'],
    ['two links on a line', 'https://example.com/a https://example.com/b.pdf'],
    ['a link that names its file, and words after it', 'https://example.com/a.zip and b.pdf'],
    ['a link that ends in a slash', 'https://example.com/a/ see report.pdf'],
    ['a site alone', 'https://example.com see report.pdf'],
    ['words that name no file', 'https://example.com/page is worth a read'],
    ['a link and a magnet', 'https://example.com/page magnet:?xt=urn:btih:x&dn=film.mkv'],
    ['a number after the link', 'https://example.com/tool version 2.5'],
    ['a text before the link', 'see https://example.com/one two.pdf'],
  ])('says nothing of %s', (_what, text) => {
    expect(isCutAtSpace(text)).toBe(false);
  });
});

describe('extractMagnets', () => {
  const HASH = '842783e3005495d5d1637f5364b59343c7844707';

  it('finds every magnet in a pasted text, once each, with all its parameters', () => {
    const one = `magnet:?xt=urn:btih:${HASH}&dn=ubuntu-24.04.iso&tr=udp%3A%2F%2Ftracker.example%3A1337`;
    const two = 'magnet:?dn=other&xt=urn:btih:ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    expect(extractMagnets(`Get ${one}, then ${two} and ${one} again.`)).toEqual([one, two]);
  });

  it('finds each of two magnets with nothing between them, and a link after one (#855)', () => {
    const [first, second] = [
      `magnet:?xt=urn:btih:${'a'.repeat(40)}`,
      `magnet:?xt=urn:btih:${'b'.repeat(40)}&dn=Film`,
    ];
    expect(extractMagnets(first + second)).toEqual([first, second]);
    expect(extractMagnets(`https://a.example/x.zip${second}`)).toEqual([second]);
    expect(extractLinks(`https://a.example/x.zip${second}`)).toEqual(['https://a.example/x.zip']);
  });

  it('finds no magnet without a hash Scia can send, and no http link', () => {
    expect(
      extractMagnets('magnet:?dn=nothing magnet:?xt=urn:btih:1234 https://example.com/a.zip'),
    ).toEqual([]);
  });

  it('leaves the magnets out of the links, and the links out of the magnets', () => {
    expect(extractLinks(`magnet:?xt=urn:btih:${HASH}`)).toEqual([]);
  });

  it('reads a long run of punctuation inside a magnet once, and refuses it as longer than a magnet', () => {
    const magnet = `magnet:?xt=urn:btih:${HASH}&dn=${'!'.repeat(LONG_RUN)}x`;
    const started = Date.now();
    expect(extractMagnets(magnet)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(BOUND_MS);
  });

  it("takes no tracker of a magnet for a link: it is the magnet's, not a file", () => {
    const magnet = `magnet:?xt=urn:btih:${HASH}&tr=http://tracker.example.org:6969/announce&tr=udp://open.example:1337`;

    expect(extractLinks(`${magnet} and https://example.com/a.zip`)).toEqual([
      'https://example.com/a.zip',
    ]);
    expect(extractMagnets(magnet)).toEqual([magnet]);
  });
});

describe('magnetUri', () => {
  it('takes a magnet with a hash of its torrent, wherever the hash stands in it', () => {
    expect(magnetUri.safeParse(`magnet:?xt=urn:btih:${'a'.repeat(40)}`).success).toBe(true);
    expect(magnetUri.safeParse(`magnet:?dn=x&xt=urn:btih:${'a'.repeat(40)}&tr=y`).success).toBe(
      true,
    );
  });

  it('refuses what is not one: another scheme, no hash, a hash of the wrong length, a space', () => {
    for (const refused of [
      `http://example.com/?xt=urn:btih:${'a'.repeat(40)}`,
      'magnet:?dn=x',
      `magnet:?xt=urn:btih:${'a'.repeat(39)}`,
      `magnet:?xt=urn:btih:${'a'.repeat(40)} more`,
      `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=${'x'.repeat(9000)}`,
    ]) {
      expect(magnetUri.safeParse(refused).success, refused.slice(0, 50)).toBe(false);
    }
  });
});
