import { describe, expect, it } from 'vitest';
import { pastedIn } from './pasted.ts';

const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;

describe('pastedIn', () => {
  it('takes an address with no https:// as a browser does (#861)', () => {
    const linksIn = (text: string) => pastedIn(text).links;

    expect(linksIn(' www.example.com/file.zip ')).toEqual(['https://www.example.com/file.zip']);
    expect(linksIn('files.example.co.uk:8443/a?b=c')).toEqual([
      'https://files.example.co.uk:8443/a?b=c',
    ]);
    expect(linksIn('www.example.com')).toEqual(['https://www.example.com']);
    expect(linksIn('Bücher.example/a.pdf')).toEqual(['https://Bücher.example/a.pdf']);
  });

  it('takes each of a line of addresses, and of the lines around a text', () => {
    expect(pastedIn('a.example/1.zip www.b.example/2.zip').links).toEqual([
      'https://a.example/1.zip',
      'https://www.b.example/2.zip',
    ]);
    expect(pastedIn(`Two files:\r\na.example/1.zip\r\n${MAGNET}`)).toEqual({
      links: ['https://a.example/1.zip'],
      magnets: [MAGNET],
    });
  });

  it('guesses at nothing that may be a text', () => {
    for (const text of [
      'see www.example.com/file.zip',
      'example.com',
      'www...',
      'setup.exe',
      'and/or',
      '2.5/3.0',
      'me@example.com/a',
      'C:\\files\\a.zip',
      '/home/me/a.b/c',
      'e.g./i.e.',
      '1.2.3.4/a.zip',
    ]) {
      expect(pastedIn(text).links, text).toEqual([]);
    }
  });

  it('leaves what stands beside a whole link, which may be the rest of its name', () => {
    const cut = 'https://a.example/dl/Some Show.Name.S01/ep1.mkv';
    expect(pastedIn(cut)).toEqual({ links: ['https://a.example/dl/Some'], magnets: [], cut: true });
    expect(pastedIn(`${MAGNET}&dn=Some Show.S01/ep1`).links).toEqual([]);
  });

  it('reads a long text once', () => {
    const began = performance.now();
    for (const run of ['a.', 'a', 'www.', 'a.example/b ', '- ']) pastedIn(run.repeat(100_000));
    expect(performance.now() - began).toBeLessThan(1000);
  });
});
