import { DownloadFailure } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { isUnanswered, RemoteError, retryWaitMs } from './remote-source.ts';

const refusal = (status: number, retryAfterMs?: number) =>
  new RemoteError(DownloadFailure.HttpStatus, true, 'Refused.', { status, retryAfterMs });

describe('the wait before a host is asked again (#656)', () => {
  it.each([
    ['a busy host that asks for longer, from the second refusal', 2, refusal(503, 30_000), 30_000],
    ['the same said with a 429', 2, refusal(429, 60_000), 60_000],
    ['a first refusal, whatever the host asks', 1, refusal(503, 30_000), 1000],
    ['a host that asks for less than Scia waits', 2, refusal(503, 10), 1000],
    ['a host that asks for more than a minute', 2, refusal(503, 60_001), 1000],
    ['a host that says nothing', 2, refusal(503), 1000],
    ['a server that failed, and is not busy', 2, refusal(500, 30_000), 1000],
    ['a dropped connection', 2, new Error('reset'), 1000],
  ])('of %s', (_, attempt, error, wait) => {
    expect(retryWaitMs(attempt, error, 1000)).toBe(wait);
  });
});

describe('isUnanswered', () => {
  const failing = (code: string | undefined, retryable = true) =>
    new RemoteError(DownloadFailure.Network, retryable, 'No.', {
      cause: Object.assign(new Error('No.'), { code }),
    });

  it('is a host nobody reached, or a line that dropped (#724)', () => {
    for (const code of [
      'ECONNREFUSED',
      'ECONNRESET',
      'ENOTFOUND',
      'EAI_AGAIN',
      'ETIMEDOUT',
      'UND_ERR_SOCKET',
    ]) {
      expect(isUnanswered(failing(code)), code).toBe(true);
    }
  });

  it('is read under the error a request wraps it in', () => {
    const wrapped = new TypeError('fetch failed', { cause: failing('ECONNREFUSED').cause });
    expect(
      isUnanswered(new RemoteError(DownloadFailure.Network, true, 'No.', { cause: wrapped })),
    ).toBe(true);
  });

  it('is not one that answers what will be the same tomorrow, nor a refusal', () => {
    for (const code of ['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'constructor']) {
      expect(isUnanswered(failing(code)), code).toBe(false);
    }
    expect(isUnanswered(failing(undefined))).toBe(false);
    expect(isUnanswered(failing('ECONNRESET', false))).toBe(false);
    expect(isUnanswered(new RemoteError(DownloadFailure.Network, true, 'No.'))).toBe(false);
    expect(
      isUnanswered(new RemoteError(DownloadFailure.HttpStatus, true, 'No.', { status: 500 })),
    ).toBe(false);
    expect(isUnanswered(new Error('No.'))).toBe(false);
  });
});
