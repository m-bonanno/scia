import { DownloadFailure } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { RemoteError, retryWaitMs } from './remote-source.ts';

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
