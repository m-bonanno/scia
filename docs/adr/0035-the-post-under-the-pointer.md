# ADR 0035 — On a site of posts, the extension sends the post, and reads the page to find it

- **Status**: accepted; amended by [ADR 0042](./0042-the-posts-of-linkedin.md): on LinkedIn, whose feed links to no post, its number is read among the page's own scripts, by the permission `scripting`; and by [ADR 0044](./0044-the-files-a-page-links-to.md), point 2: on any other page a function of the extension reads the links, as the popup opens
- **Date**: 2026-12-28

## Context

On 1.1.0-beta.9 the owner saw the popup list, on a post of photos, sixteen videos of the page before, and a right-click on a photo that did not offer Scia. Instagram changes the address without loading a page, its player loads the files of posts nobody asked for, by names that say nothing, and the browser sees neither a picture nor a link where the photo is: a layer over it is the likely cause. What the person wants there is the post (#211, #674).

## Decision

1. **On Instagram, TikTok, Facebook and X the extension sends the address of a post**, which Scia reads (ADR 0009), in the place of the files the site's player loads, wherever a post is known. Only an address Scia's reader takes is a post's (`posts.ts`).
2. **A script of the extension runs in the pages of those four sites, and in no other** (`content_scripts`; `post-under-pointer.ts`). It remembers which element was right-clicked and, once the extension's menu is pressed, answers with the address of the post it belongs to: the link it is in, the first post linked in the item of a feed it is in, or the page's own. For an item that links to no post, the one beside it is never taken. It changes nothing in the page, and sends nothing by itself.
3. **What the page answers is taken only when it is the address of a post** of one of the four sites, or of stories of Instagram (#698): a page can write any link.
4. **The menu is there on the whole page of those sites**, as "Download this post with Scia", where the browser sees no link and no picture under the pointer: a video too, whose address a player often keeps to the page (`blob:`), so that "Download with Scia" is not offered on it.
5. **The popup offers "Download this post"** in the place of the list, on the page of a post. On a live, which is no post, the list stays, and so it does on a story Scia does not read; on a story of Instagram, or on the page of a person's stories, it offers those (#698), told by the page's own address and never by a link in a post. Those need the session handed over (ADR 0034): without it Scia says that the site asks to sign in, where the list gave the pieces of a story's video. Elsewhere on those sites the files are not gathered, and the popup says how to download a post.

## Alternatives considered

- **Emptying the list when the address changes, on these sites too.** Not enough: a site loads the next video before its address changes, and a post of photos would have nothing.
- **The popup alone, with nothing read in the page.** The owner chose both (28 December 2026): in a feed, the address is not the post's.

## Consequences

- It relies on what a site marks as an item of a feed (`article`, `aria-posinset`): one that stops doing so leaves the post's own page.
- The script can read what those four sites show to the person. No permission is added: `<all_urls>` was given for the files a page loads (ADR 0002). That it looks for a post's link alone is Scia's rule, held by specs.
- A site that draws a menu of its own at a right-click hides the browser's: there the popup is the way.
- A tab opened before the extension was installed has no script until it is loaded again: the page's own address is used.
