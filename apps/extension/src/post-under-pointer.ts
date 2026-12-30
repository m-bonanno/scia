import { type PageQuestion, POSTS_HERE, WHICH_POST } from './ask-page.ts';
import { postAt, readerOf } from './posts.ts';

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

chrome.runtime.onMessage.addListener(({ ask, kept }: PageQuestion, _sender, answer) => {
  const reader = readerOf(location.href);
  reader?.told(kept);
  if (ask === POSTS_HERE) answer(reader?.postsIn(document) ?? []);
  if (ask !== WHICH_POST) return;
  answer(clicked === undefined ? undefined : postAt(clicked, location.href));
});
