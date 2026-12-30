import { readFileSync } from 'node:fs';
import { extractLinks, extractMagnets } from '@scia/contracts/links';
import { describe, expect, it, type Mock, vi } from 'vitest';
import { type ProblemDeps, reportProblem } from './problem-report.ts';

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
