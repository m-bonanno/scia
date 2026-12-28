import type { SessionCookie } from '@scia/contracts';
import { PageFailure } from '@scia/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PageError } from './media-choice.ts';
import type { PageMedia, PageReader } from './page-reader.ts';
import { SessionReader } from './session-reader.ts';

const PAGE = 'https://www.instagram.com/p/abc/';
const media: PageMedia = { title: 'A video', formats: [] };
const cookies: SessionCookie[] = [];

function refused(failure: PageFailure, mendable: boolean): PageError {
  const error = new PageError(failure, 'Refused.');
  error.mendable = mendable;
  return error;
}

describe('SessionReader', () => {
  const read = vi.fn<PageReader['read']>();
  const lend = vi.fn<() => { cookies: SessionCookie[]; forgotten: AbortSignal } | undefined>();
  let forget: AbortController;
  let stop: AbortController;
  let reader: SessionReader;

  beforeEach(() => {
    forget = new AbortController();
    stop = new AbortController();
    read.mockReset();
    lend.mockReset().mockReturnValue({ cookies, forgotten: forget.signal });
    reader = new SessionReader({ read, readTitle: async () => 'A title' }, { lend });
  });
  const failure = () =>
    reader.read(PAGE, stop.signal).then(
      () => undefined,
      (error: unknown) => (error instanceof PageError ? error.failure : error),
    );
  // The read with the session, held until it is stopped.
  const untilStopped: PageReader['read'] = (_url, signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });

  it('reads as anyone a page anyone sees, whatever is held', async () => {
    read.mockResolvedValueOnce(media);

    expect(await reader.read(PAGE, stop.signal)).toBe(media);
    expect(read.mock.calls).toEqual([[PAGE, stop.signal]]);
    expect(lend).not.toHaveBeenCalled();
  });

  it('reads once more with the session a page that asks for one', async () => {
    read
      .mockRejectedValueOnce(refused(PageFailure.VideoUnavailable, true))
      .mockResolvedValueOnce(media);

    expect(await reader.read(PAGE, stop.signal)).toBe(media);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1]?.[2]).toBe(cookies);
  });

  it('never uses it for a refusal no session mends', async () => {
    read.mockRejectedValue(refused(PageFailure.Robot, false));

    expect(await failure()).toBe(PageFailure.Robot);
    expect(read).toHaveBeenCalledOnce();
    expect(lend).not.toHaveBeenCalled();
  });

  it('says what the site said when no session is held', async () => {
    lend.mockReturnValue(undefined);
    read.mockRejectedValue(refused(PageFailure.SignIn, true));

    expect(await failure()).toBe(PageFailure.SignIn);
    expect(read).toHaveBeenCalledOnce();
  });

  it('says so when the site refuses the session too, and any other failure as it is', async () => {
    read.mockRejectedValue(refused(PageFailure.SignIn, true));
    expect(await failure()).toBe(PageFailure.SessionRefused);

    // Facebook's reader and X's, once signed in.
    read
      .mockRejectedValueOnce(refused(PageFailure.SignIn, true))
      .mockRejectedValueOnce(refused(PageFailure.Unreadable, false));
    expect(await failure()).toBe(PageFailure.SessionRefused);

    read
      .mockRejectedValueOnce(refused(PageFailure.SignIn, true))
      .mockRejectedValueOnce(refused(PageFailure.SiteBusy, false));
    expect(await failure()).toBe(PageFailure.SiteBusy);
  });

  it('never has the sign-in page fetched as the file, when the session finds nothing', async () => {
    read.mockRejectedValueOnce(refused(PageFailure.SignIn, true)).mockResolvedValueOnce(undefined);

    expect(await failure()).toBe(PageFailure.SignIn);
  });

  it('ends the read when the site is forgotten, as if it had never been held', async () => {
    read
      .mockRejectedValueOnce(refused(PageFailure.SignIn, true))
      .mockImplementationOnce(untilStopped);
    const reading = failure();
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2);
    });
    forget.abort();

    expect(await reading).toBe(PageFailure.SignIn);
  });

  it('stops with the download, for the download’s own reason', async () => {
    read
      .mockRejectedValueOnce(refused(PageFailure.SignIn, true))
      .mockImplementationOnce(untilStopped);
    const reading = failure();
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2);
    });
    const paused = new Error('paused');
    stop.abort(paused);

    expect(await reading).toBe(paused);
  });

  it('reads a title as anyone', async () => {
    expect(await reader.readTitle(PAGE, stop.signal)).toBe('A title');
    expect(lend).not.toHaveBeenCalled();
  });
});
