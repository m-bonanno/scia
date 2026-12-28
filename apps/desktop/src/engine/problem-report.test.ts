import { readFileSync } from 'node:fs';
import { extractLinks, extractMagnets } from '@scia/contracts/links';
import { describe, expect, it, type Mock, vi } from 'vitest';
import { cleaned, type ProblemDeps, reportProblem } from './problem-report.ts';

const now = new Date(2026, 11, 28, 12, 0, 0);
const at = (line: string) => `[2026-12-28 11:00:00.000] [warn]  ${line}\n`;
const FAILED = '{"event":"download_failed","id":"a1b2","failure":"pageUnreadable"}';

type Copy = Mock<ProblemDeps['copy']>;
type Open = Mock<ProblemDeps['open']>;
type Given = ProblemDeps & { readonly copy: Copy; readonly open: Open };

function deps(changes: Partial<Given> = {}): Given {
  return {
    version: '1.1.0',
    platform: 'linux',
    system: 'linux 7.3.9 x64',
    now: () => now,
    log: () => at('[engine] {"event":"listening"}'),
    addressOf: async () => 'https://www.instagram.com/p/AbC/',
    copy: vi.fn<ProblemDeps['copy']>(async () => undefined),
    open: vi.fn<ProblemDeps['open']>(async () => undefined),
    ...changes,
  };
}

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

describe('reportProblem', () => {
  it('copies the report, then opens the form of a bug with what fits', async () => {
    const given = deps();
    expect(await reportProblem(undefined, given)).toBe('opened');

    const report = given.copy.mock.calls[0]![0];
    expect(report).toContain('Scia 1.1.0 on linux 7.3.9 x64');
    expect(report).toContain('"event":"listening"');
    const url = new URL(given.open.mock.calls[0]![0]);
    expect(url.origin + url.pathname).toBe('https://github.com/m-bonanno/scia/issues/new');
    expect(url.searchParams.get('template')).toBe('bug.yml');
    expect(url.searchParams.get('version')).toBe('1.1.0');
    expect(url.searchParams.get('where')).toBe('App (Linux)');
    expect(url.searchParams.get('log')).not.toContain('listening');
  });

  it('fills fields the form has', async () => {
    const form = readFileSync(
      new URL('../../../../.github/ISSUE_TEMPLATE/bug.yml', import.meta.url),
      'utf8',
    );
    for (const platform of ['linux', 'win32']) {
      const given = deps({ platform });
      await reportProblem(undefined, given);
      const { searchParams } = new URL(given.open.mock.calls[0]![0]);
      for (const field of ['version', 'where', 'log']) {
        expect(searchParams.has(field)).toBe(true);
        expect(form).toMatch(new RegExp(`^ +id: ${field}$`, 'm'));
      }
      expect(form).toContain(`- ${searchParams.get('where')}\n`);
    }
  });

  it('begins with the failure of the download it is asked about, its site and no link', async () => {
    const given = deps({ log: () => at(`[engine] ${FAILED}`) + at('[engine] {"event":"other"}') });
    await reportProblem('a1b2', given);

    const report = given.copy.mock.calls[0]![0];
    expect(report.split('\n').slice(1, 3)).toEqual([
      'A download from www.instagram.com failed:',
      `[2026-12-28 11:00:00.000] [warn]  [engine] ${FAILED}`,
    ]);
    expect(new URL(given.open.mock.calls[0]![0]).searchParams.get('log')).toContain(FAILED);
    expect(extractLinks(report)).toEqual([]);
    expect(extractMagnets(report)).toEqual([]);
  });

  it('tells the problem without an engine that answers', async () => {
    const given = deps({ addressOf: () => Promise.reject(new Error('Gone.')) });
    expect(await reportProblem('a1b2', given)).toBe('opened');
    expect(given.copy.mock.calls[0]![0]).toContain('A download failed');
  });

  it('refuses what is not an id', async () => {
    const given = deps();
    await expect(reportProblem('../settings', given)).rejects.toThrow('Not a download id.');
    expect(given.copy).not.toHaveBeenCalled();
  });

  it('keeps the address short enough for Windows, and the copy to the newest lines', async () => {
    const long = '{"event":"download_failed","id":"a1b2","said":"' + '“è” '.repeat(900) + '"}';
    const given = deps({ log: () => at('first') + at('x').repeat(300) + at(long) });
    await reportProblem('a1b2', given);
    expect(given.open.mock.calls[0]![0].length).toBeLessThanOrEqual(2000);
    expect(given.copy.mock.calls[0]![0]).not.toContain('first');
  });

  it('says that no page opened, the report copied all the same', async () => {
    const given = deps({
      open: vi.fn<ProblemDeps['open']>(() => Promise.reject(new Error('No browser.'))),
    });
    expect(await reportProblem(undefined, given)).toBe('copied');
    expect(given.copy).toHaveBeenCalledOnce();
  });
});
