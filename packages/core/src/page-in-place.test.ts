import { describe, expect, it } from 'vitest';
import { isPageInPlace, knownNamesOf } from './page-in-place.ts';

const bytes = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const utf16 = (text: string, isLittle: boolean) =>
  Uint8Array.from(
    Array.from(`\ufeff${text}`).flatMap((letter) => {
      const code = letter.charCodeAt(0);
      const pair = [code & 0xff, code >> 8];
      return isLittle ? pair : pair.toReversed();
    }),
  );
const given = (...names: string[]) => knownNamesOf({ given: names, fromAddress: [] });
const fromAddress = (...names: string[]) => knownNamesOf({ given: [], fromAddress: names });

describe('the names of a file of a known kind', () => {
  it.each(['film.mkv', 'song.mp3', 'photo.jpg', 'setup.zip', 'book.pdf', 'setup.exe', 'FILM.MKV.'])(
    'has %s, from the host and from an address',
    (name) => {
      expect(given(name)).toEqual([name]);
      expect(fromAddress(name)).toEqual([name]);
    },
  );

  it.each(['page.html', 'sample.bin', 'download', ''])('has not %o', (name) => {
    expect(given(name)).toEqual([]);
    expect(fromAddress(name)).toEqual([]);
  });

  it.each(['example.com', 'app.js', 'x.lnk', 'x.url', 'EXAMPLE.COM.'])(
    'has %s from the host, and not from an address, where it is something else (#802)',
    (name) => {
      expect(given(name)).toEqual([name]);
      expect(fromAddress(name)).toEqual([]);
    },
  );

  it('has those of both', () => {
    expect(
      knownNamesOf({ given: ['film.mkv', 'get'], fromAddress: ['notes.txt', 'example.com'] }),
    ).toEqual(['film.mkv', 'notes.txt']);
  });
});

describe('a page in the place of a file', () => {
  it.each([
    ['a doctype', '<!doctype html><title>Sign in</title>'],
    ['a doctype in capitals', '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN">'],
    ['a tag', '<html lang="en">'],
    ['a tag with no attribute', '<HEAD>'],
    ['a tag closed at once', '<br/>'],
    ['white space first', '\r\n\t  <html>'],
    ['a comment first', '<!-- made by hand --><!-- twice -->\n<!doctype html>'],
    ['an XHTML prolog', '<?xml version="1.0" encoding="utf-8"?>\n<html xmlns="x">'],
    ['a UTF-8 mark', '\xef\xbb\xbf<!doctype html>'],
    ['letters in Latin-1', '<title>\xe9t\xe9</title>'],
    ['a byte no text has, further on', '<!doctype html>\x00\x01'],
  ])('is one that begins with %s', (_what, page) => {
    expect(isPageInPlace(bytes(page), ['film.mkv'])).toBe(true);
    expect(isPageInPlace(bytes(page), ['notes.txt'])).toBe(true);
  });

  it.each([true, false])('is one in UTF-16, little-endian: %s', (isLittle) => {
    expect(isPageInPlace(utf16('<!doctype html>', isLittle), ['notes.txt'])).toBe(true);
    expect(isPageInPlace(utf16('A note', isLittle), ['notes.txt'])).toBe(false);
    expect(isPageInPlace(utf16('A note', isLittle), ['film.mkv'])).toBe(true);
  });

  it('is one compressed, but for a file that is so itself', () => {
    const gzip = Uint8Array.of(0x1f, 0x8b, 8, 0, 0);
    expect(isPageInPlace(gzip, ['film.mkv'])).toBe(true);
    expect(isPageInPlace(gzip, ['notes.txt'])).toBe(true);
    expect(isPageInPlace(gzip, ['backup.tar.gz'])).toBe(false);
    expect(isPageInPlace(gzip, ['backup.TGZ'])).toBe(false);
  });

  it.each([
    ['a video', Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x3c)],
    ['a byte no text has', bytes('RIFF\x0b')],
    ['a PDF whose head is all text', bytes('%PDF-1.7\n1 0 obj')],
  ])('is not %s', (_what, head) => {
    expect(isPageInPlace(head, ['book.pdf'])).toBe(false);
  });

  it('is plain text, but where every name is of a file that may be text', () => {
    const text = bytes('Link expired');
    expect(isPageInPlace(text, ['film.mkv'])).toBe(true);
    expect(isPageInPlace(text, ['notes.txt'])).toBe(false);
    expect(isPageInPlace(text, ['install.sh', 'notes.TXT'])).toBe(false);
    expect(isPageInPlace(text, ['notes.txt', 'film.mkv'])).toBe(true);
  });

  it('is not a drawing in letters', () => {
    const drawing = '<?xml version="1.0"?>\n<!-- drawn -->\n<svg xmlns="x"></svg>';
    expect(isPageInPlace(bytes(drawing), ['logo.svg'])).toBe(false);
    expect(isPageInPlace(bytes(drawing), ['photo.jpg'])).toBe(true);
  });

  it('takes a tag only whole', () => {
    expect(isPageInPlace(bytes('<header>'), ['notes.txt'])).toBe(false);
    expect(isPageInPlace(bytes('<a'), ['notes.txt'])).toBe(false);
  });

  it.each([
    ['nothing at all', ''],
    ['a comment that never ends', '<!-- and on <html>'],
    ['an XML line that never ends', '<?xml version="1.0" <html>'],
  ])('reads %s as text', (_what, head) => {
    expect(isPageInPlace(bytes(head), ['film.mkv'])).toBe(true);
    expect(isPageInPlace(bytes(head), ['notes.txt'])).toBe(false);
  });

  it('reads a head made to be slow at once', () => {
    const start = Date.now();
    for (const piece of ['<!--', '<!---->', ' ', '<?xml?>', '<']) {
      isPageInPlace(bytes(piece.repeat(100_000)), ['film.mkv']);
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
