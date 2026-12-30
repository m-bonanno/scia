import { describe, expect, it } from 'vitest';
import { cleaned } from './cleaned.ts';

describe('cleaned', () => {
  it.each([
    ['a link', 'at https://www.instagram.com/p/AbC/?x=1 now', 'at <link www.instagram.com> now'],
    ['a link of a computer', 'http://192.168.1.7:80/a', '<link <ip>>'],
    ['a magnet', 'got magnet:?xt=urn:btih:abc&dn=Film', 'got <magnet>'],
    [
      'a path between quotes, and what follows it when the end is not sure',
      "open '/home/mario/Film d'amore.mkv' failed",
      "open '<path>",
    ],
    ['another folder', 'cannot write /mnt/disk/My film (2020) x.mkv', 'cannot write <path>'],
    [
      'the code of Scia',
      'at f (/opt/Scia/app.asar/out/main.js:12:3)',
      'at f (<app>/out/main.js:12:3)',
    ],
    [
      'an address of a computer',
      'from 93.184.216.34 and 2001:db8:0:0:0:ff00:42:8329',
      'from <ip> and <ip>',
    ],
    ['a key', 'k 0123456789abcdefABCDEF0123', 'k <hidden>'],
    ['a mail', 'to a.b@example.com', 'to <mail>'],
    [
      'a site whose account is used',
      '{"event":"session_kept","site":"instagram"}',
      '{"event":"session_kept","site":"<site>"}',
    ],
  ])('takes out %s', (_what, text, expected) => {
    expect(cleaned(text)).toBe(expected);
  });

  it.each([
    ['another person', 'EACCES /home/mariolina/Secret film.mkv', 'EACCES <path>'],
    ['an apostrophe', `{ path: "/home/mario/L'ultimo bacio.mkv" }`, '{ path: "<path>" }'],
    ['an apostrophe and a space', "open '/home/mario/Un po' di me.mkv'", 'open <path>'],
    ['two paths', "rename '/a/b' -> '/c/d'", 'rename <path>'],
  ])('takes out the whole of a path with %s', (_what, text, expected) => {
    expect(cleaned(text)).toBe(expected);
  });

  it('leaves what follows a path between quotes', () => {
    expect(cleaned(`{"error":"open '/a/b'","id":"abc","message":"can't"}`)).toBe(
      `{"error":"open <path>","id":"abc","message":"can't"}`,
    );
    expect(cleaned("{ path: '/a/b', code: 'EACCES' }")).toBe("{ path: <path>, code: 'EACCES' }");
  });

  it.each(['2001:db8::8a2e:370:7334', '2001:db8::1', 'fe80::1', '::ffff:93.184.216.34'])(
    'takes out %s, an address written short',
    (address) => {
      expect(cleaned(`from ${address} now`)).toBe('from <ip> now');
    },
  );

  it('takes no time over a long run of letters', () => {
    const started = performance.now();
    cleaned('a.'.repeat(100_000));
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('takes out a path of Windows, as main writes it and as the engine does', () => {
    expect(cleaned(`open 'D:\\Film\\a b.mkv'`)).toBe('open <path>');
    expect(cleaned('{"message":"no C:\\\\Users\\\\Mario Rossi\\\\a b.mkv"}')).toBe(
      '{"message":"no <path>"}',
    );
    expect(cleaned('at \\\\nas\\film\\a.mkv')).toBe('at <path>');
  });

  it('leaves what tells the problem', () => {
    const line =
      '[2026-12-28 11:00:00.000] [warn] [engine] {"time":"2026-12-28T10:00:00.000Z","event":"service_public_hosts_not_read","path":"/api/v1/downloads/7f9c2ba4-e88f-4a7d-9d0b-1c1f1e0f7a11","to":"2026.12.12","at":"127.0.0.1"}';
    expect(cleaned(line)).toBe(line);
  });
});
