# ADR 0037 — In a feed, the extension lists the posts the page shows, one reader for each site

- **Status**: accepted; amended by [ADR 0042](./0042-the-posts-of-linkedin.md): LinkedIn too, by what its page keeps and writes nowhere
- **Date**: 2026-12-28

## Context

ADR 0035 sends the post in the place of the pieces a player loads, and in a feed left the popup with nothing to list: the owner missed the videos it had shown. On Reddit, outside that decision, it still listed the pieces: some were the sound alone, some had no picture, and each was called as the page is. In a feed, what a person wants is a post, by its own title.

## Decision

1. **In a feed of Instagram, TikTok, Facebook, X or Reddit the popup lists the posts with a video or a picture that the page holds**, those on the screen first, 100 at most. What an item holds of another — a post it quotes, the card of a link, a comment — is not taken for it. "Download" sends the post's address; of a picture on Reddit, the address of its file.
2. **A title is the post's own** (the owner): on Reddit its title; on the others, whose posts have none, who posted it and the start of what it says.
3. **Each site has one reader**, a class that extends `PostReader` (`apps/extension/src/sites/`; the owner's shape): its hosts, what an address of a post is, what marks one, its author, words, picture. A site is added by its reader, a line in `posts.ts` and one in the manifest.
4. **The page's script reads when the popup opens**, and not before. It answers the extension alone, and the popup believes only a link its readers take for a post and a picture on `https`.
5. **A picture is asked of the host the page had it from, without cookies**, and drawn from memory: Instagram's host lets no other page draw it. None is asked for from a private window.

## Alternatives considered

- **The pieces, better named.** Reddit keeps the picture and the sound of a video in two files: neither is what a person wants.
- **One set of rules for every site, as data.** They differ in how a post is found and named, not in values alone: TikTok's feed links to no video, Reddit writes all in one element.

## Consequences

- The script now runs in Reddit's pages too, and reads the titles, authors and words of the posts shown. No permission is added (ADR 0035). Nothing it reads leaves the browser but the link of a post the person sends.
- A site that changes its markup leaves its feed unlisted, and the popup says how to download a post.
- Not listed: a gallery of Reddit, which Scia's reader does not open, and a post of Reddit shared from another community; a post Facebook links to only under the pointer; the grid of a profile, but for TikTok's.
- Reddit may ask a reader for an account, and Scia hands it none: Reddit is not among the sites of ADR 0034.
