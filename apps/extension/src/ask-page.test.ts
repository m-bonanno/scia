import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askPage, WHICH_POST } from './ask-page.ts';

const sendMessage = vi.fn(async () => 'said');
const executeScript = vi.fn(async (_wanted: object): Promise<unknown[]> => [
  { result: { a: 'b' } },
]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('chrome', { tabs: { sendMessage }, scripting: { executeScript } });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const asked = (kept: unknown) => [[7, { ask: WHICH_POST, kept }, { frameId: 0 }]];

describe('what the page’s script is asked (#929, docs/adr/0042)', () => {
  it('runs nothing among the scripts of a site that links to its posts', async () => {
    expect(await askPage({ id: 7, url: 'https://www.instagram.com/' }, WHICH_POST)).toBe('said');
    expect(executeScript).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls).toEqual(asked(undefined));
  });

  it('carries what LinkedIn’s own scripts keep, read in the tab’s page alone', async () => {
    await askPage({ id: 7, url: 'https://www.linkedin.com/feed/' }, WHICH_POST);
    expect(executeScript).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ target: { tabId: 7 }, world: 'MAIN' }),
    );
    expect(sendMessage.mock.calls).toEqual(asked({ a: 'b' }));
  });

  it('asks all the same where nothing can be run or nothing came back', async () => {
    const url = 'https://www.linkedin.com/feed/';
    executeScript.mockRejectedValueOnce(new Error('Cannot access contents of the page.'));
    await askPage({ id: 7, url }, WHICH_POST);
    executeScript.mockResolvedValueOnce([]);
    await askPage({ id: 7, url }, WHICH_POST);
    expect(sendMessage.mock.calls).toEqual([...asked(undefined), ...asked(undefined)]);
  });
});
