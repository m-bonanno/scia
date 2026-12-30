# ADR 0044 — The popup reads the links of the page in front

- **Status**: accepted
- **Date**: 2026-12-30

## Context

The popup listed the videos and the sounds a page had loaded. A page of small pictures, each a link to the full one, gave nothing: the full pictures are only linked, and the browser hears of a file once it is asked for (#767). Which files a page links to is written in the page alone.

## Decision

1. **As the popup opens, one function of the extension runs in the page of the tab in front** (`linksHere`, by `chrome.scripting`) and gives each link with the addresses of the pictures inside it. It runs once, in the main frame, beside the page's own scripts and not among them, and changes nothing. It does not wait for the page to end loading.
2. **What is listed is what the address says**: a link whose path ends as a picture, a video or a sound does, at most the first 1,000. The page about a file of a wiki, "File:Cranes.jpg", is left out: it ends as the file does. No host is asked what a link holds.
3. **Nothing of it leaves the browser** but the files the person sends, with the page's address and title (ADR 0002), and one request for the small picture the page shows in the link, once its row is seen, without cookies, and never from a private window. The file itself is not asked for before it is sent.
4. **Never on a site of posts**: there the popup offers posts (ADR 0035, ADR 0037).
5. **The number on the icon stays that of the files a page loaded.** To count the links, every page would be read with the popup never opened.

This changes point 2 of [ADR 0035](./0035-the-post-under-the-pointer.md), by which a script of the extension runs in the pages of the sites of posts "and in no other".

## The price

The permission `scripting` is not new (ADR 0042), and the browser shows no warning for it. With it and `<all_urls>`, the extension can run a script in any page. That it reads the links of the page in front, once, as the popup opens, is Scia's rule, held by specs.

## Alternatives considered

- **A script of the extension in every page** (`content_scripts`). It would run in each page a person visits, with the popup never opened.
- **Asking each host what a link holds.** It would find a file whose address does not say so, at the price of hundreds of requests for a page the person only looked at.
- **`activeTab` in the place of `<all_urls>`.** It gives the page in front alone, but the files a page loads could no longer be heard.

## Consequences

- A picture behind an address such as `view.php?id=3` is not listed. A right-click on it still offers "Download with Scia".
- A link in a frame of the page, or inside a closed element of the page's own (a shadow tree), is not read.
- A file loaded at an address other than the one linked, after a redirect, is two rows.
