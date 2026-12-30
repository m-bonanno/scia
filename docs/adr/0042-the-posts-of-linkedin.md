# ADR 0042 — LinkedIn's posts: their number read among the page's own scripts, their video by a reader of Scia's own

- **Status**: accepted
- **Date**: 2026-12-30

## Context

The owner right-clicked a video in LinkedIn's feed and found nothing of Scia's (#929). ADR 0035 and ADR 0037 find a post by the link its item holds. LinkedIn's feed holds none: no link to the post, and no number of it in any attribute. The number is only in what the page's React keeps beside each element, which a script of an extension does not see: it runs in a world of its own.

A post's page, asked without an account, comes in two forms. To a program that says its name, LinkedIn gave a page with the video's files, whole, 12 times out of 12 (four addresses of three public posts, three times each, 30 December 2026). To one that says it is a browser, as yt-dlp does, it gave that page once out of 4, and otherwise one with no video in it, which yt-dlp cannot read. And yt-dlp, as Scia runs it, takes no address of the kind most videos of the feed have (`urn:li:ugcPost:…`).

## Decision

1. **The extension asks for one more permission, `scripting`** (the owner: "Sì, usalo"), to run one function among the page's own scripts (`world: 'MAIN'`), in the tab the person is using, on LinkedIn's pages alone, and only as they press "Download this post with Scia" or open the popup. Chrome shows no warning for it.
2. **The function reads the number of the posts in the page, and nothing else of them** (`numbersOfItems`): it gives back, for each item marked as one of the feed, its number, only where the item holds exactly one. An item with none, as an advertisement, or with two, has none, and is never taken for the one beside it. It changes nothing, and what it reads is bounded.
3. **What it gives back is believed as a page's word is**: only a number of the shape LinkedIn gives one, from which the extension writes the address itself.
4. **A site's reader says whether it needs this** (`keptByPage` of `PostReader`): the sites that link to their posts run nothing in the page's world.
5. **The engine reads a post of LinkedIn by itself** (`LinkedInPosts`), before yt-dlp, from the post's own page: one request, as Scia, with no cookie. It takes the files the page gives its player, and of the first article alone, which is the post: another post's video is never taken for it.
6. **A post shown only to signed-in people fails and says so.** LinkedIn is not among the sites of ADR 0034. The number `999`, by which LinkedIn refuses a program, is said as any site that takes Scia for a robot: nothing is tried to get past it.

## Alternatives considered

- **No new permission, and only the page of one post.** Its address names it. In the feed, where the owner met the lack, nothing would change.
- **A script of the manifest in the page's world.** No permission, but it would run in every page of LinkedIn, whether or not anybody asks, and would have to speak with the extension through the page, where any script can listen.
- **The files the feed's player holds.** They are in the same data, signed for the person's account and for a time: Scia sends the post, not the files of its player (ADR 0035).
- **yt-dlp for the page, given the address it takes.** It reads the page as a browser, and mostly gets the one with no video.

## Consequences

- LinkedIn can change what its React keeps, or its marks: its feed is then unlisted, and the entry of the menu downloads nothing there. The page of one post goes on working, by its address.
- The popup lists the posts of the feed with a video, by what they say: who wrote one is not told apart, in the page, from who liked it. A picture, a document or an article of LinkedIn is not downloaded.
- On LinkedIn the popup no longer lists the files a player loads, as on the other sites of posts, but where there is no post: a lesson, a live, an event, a message (`withoutPosts`).
- `scripting` with `<all_urls>` could run a script in any page. Scia's runs it in LinkedIn's alone.
