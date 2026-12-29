import { failureCode } from './failure-code.ts';

export interface PageLog {
  warn(message: string, details: object): void;
}

// The page tells the person only that something failed: the log says what the page asked, and why
// main could not do it (#795).
export async function answerPage(
  channel: string,
  work: () => unknown,
  log: PageLog,
): Promise<unknown> {
  try {
    return await work();
  } catch (error) {
    // `fetch` says what stopped it in its cause alone.
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    log.warn('page_not_answered', { channel, error: failureCode(cause) });
    throw error;
  }
}
