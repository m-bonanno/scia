import { postAt, POSTS_HERE, readerOf, WHICH_POST } from './posts.ts';

// Runs in the pages of the sites of posts (docs/adr/0035, 0037): it remembers what was
// right-clicked, and says which post that is when the extension's menu is pressed, and which posts
// the page shows when the popup opens. It changes nothing in the page.
let clicked: Element | undefined;

document.addEventListener(
  'contextmenu',
  (event) => {
    const [target] = event.composedPath();
    clicked = target instanceof Element ? target : undefined;
  },
  { capture: true, passive: true },
);

chrome.runtime.onMessage.addListener((message: unknown, _sender, answer) => {
  if (message === POSTS_HERE) answer(readerOf(location.href)?.postsIn(document) ?? []);
  if (message !== WHICH_POST) return;
  answer(clicked === undefined ? undefined : postAt(clicked, location.href));
});
