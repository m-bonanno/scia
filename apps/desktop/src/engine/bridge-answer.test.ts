import { describe, expect, it, vi } from 'vitest';
import { answerPage } from './bridge-answer.ts';

describe('answerPage', () => {
  it('gives the page what main answers, with no line in the log', async () => {
    const log = { warn: vi.fn() };

    expect(await answerPage('downloads.open', async () => 'opened', log)).toBe('opened');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('logs what failed by its channel and its cause, never by a message that may name a file', async () => {
    const log = { warn: vi.fn() };
    const refused = Object.assign(new Error("EPERM: not permitted, open 'C:/Users/ann/a.zip'"), {
      code: 'EPERM',
    });

    await expect(
      answerPage(
        'downloads.open',
        () => {
          throw refused;
        },
        log,
      ),
    ).rejects.toBe(refused);
    await expect(
      answerPage(
        'groups.openFolder',
        async () => Promise.reject(new DOMException('aborted', 'TimeoutError')),
        log,
      ),
    ).rejects.toThrow('aborted');
    await expect(
      answerPage(
        'downloads.reveal',
        async () =>
          Promise.reject(
            new TypeError('fetch failed', {
              cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
            }),
          ),
        log,
      ),
    ).rejects.toThrow('fetch failed');

    expect(log.warn.mock.calls).toEqual([
      ['page_not_answered', { channel: 'downloads.open', error: 'EPERM' }],
      ['page_not_answered', { channel: 'groups.openFolder', error: 'TimeoutError' }],
      ['page_not_answered', { channel: 'downloads.reveal', error: 'ECONNREFUSED' }],
    ]);
  });
});
