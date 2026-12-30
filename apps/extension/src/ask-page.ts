import { readerOf } from './posts.ts';

// What the extension's own parts ask the page's script.
export const WHICH_POST = 'which-post';
export const POSTS_HERE = 'posts-here';

export interface PageQuestion {
  readonly ask: typeof WHICH_POST | typeof POSTS_HERE;
  // What the site's reader needs and only the page's own scripts can see (docs/adr/0042).
  readonly kept: unknown;
}

async function keptBy(tabId: number, address: string | undefined): Promise<unknown> {
  const wanted = readerOf(address)?.keptByPage;
  if (wanted === undefined) return undefined;
  try {
    const [main] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: wanted.read,
      args: [...wanted.args],
    });
    return main?.result;
  } catch {
    // Without it the page still says what its own address is of.
    return undefined;
  }
}

// Asks the script that runs in the page of a site of posts; rejects when none does.
export async function askPage(
  { id, url }: { readonly id: number; readonly url: string | undefined },
  ask: PageQuestion['ask'],
): Promise<unknown> {
  const question: PageQuestion = { ask, kept: await keptBy(id, url) };
  return chrome.tabs.sendMessage(id, question, { frameId: 0 });
}
