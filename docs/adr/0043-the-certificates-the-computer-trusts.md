# ADR 0043 — The certificates the computer trusts, trusted by the engine

- **Status**: accepted
- **Date**: 2026-12-30

## Context

An antivirus that reads https, or a company's network, opens each connection and signs it again with an authority of its own, which it installs on the computer. The browser trusts what the computer trusts, so its pages open. Scia's engine is Node, which carries a list of its own and does not look at the computer's: there, every https download and AllDebrid itself failed with "The site's certificate is not valid" (#862).

## Decision

1. **The engine trusts Node's list and the computer's, both** (`trustTheComputer`), for every https connection it makes: files, streams, AllDebrid with its key, a site asked with the session handed over, the releases of yt-dlp. No connection has a list of its own.
2. **There is no switch.** The list is read once, as the engine starts, before anything asks a host. A certificate installed while Scia runs counts from its next start.
3. **What stays refused is what a browser refuses**: a certificate that has expired, one that names another host, one signed by an authority in neither list.
4. **A certificate of the computer with the name and the key of one already in Node's list is not added** (the owner, 30 December 2026). Electron's TLS takes the first certificate it finds with a name and never tries another. With such a certificate signed by an authority nobody knows, a host accepted today was refused in 7 trials out of 12. The one already there vouches for all the other would.
5. **A list that cannot be read, or is empty, leaves Node's alone**, and the log says so without naming a certificate: a name can say which antivirus or which company a computer has.
6. **On Linux the list is the system's**, not the one a browser keeps for itself.

## The price

Whoever can install a certificate on the computer can read what Scia sends, the key of AllDebrid and the sessions of sites included, as they can with the browser.

On Windows the price is a little higher than the browser's. Node gives the whole of Windows' list, and a browser leaves some of it out: a certificate Windows also marks as not trusted; the public authorities of Microsoft's programme that browsers no longer use, some with old, short keys; a server's own certificate kept among the trusted people; one that stands only among the intermediate ones and is signed by itself. Whoever holds the key of one of these, and controls the network, could read what Scia sends. The owner was told of it and accepted it.

## Alternatives considered

- **Node's list alone, as before.** Safe, and Scia does not work on those computers, where the only way out is to turn the antivirus's reading off.
- **Node's list alone for AllDebrid, both for the files.** The key would travel more safely, and nobody behind such an antivirus could connect the service.
- **Leaving out what a browser leaves out.** Node does not say which part of Windows' list a certificate came from. A list of exceptions of Scia's own would be a second judge of authorities, to keep up to date for ever.
- **The list Node adds by itself** (`NODE_USE_SYSTEM_CA`). It adds the look-alikes too.

## Consequences

- Both smoke tests install a test authority on CI's runner and see the packaged app download from a host it signed, on Windows and on Linux (Ubuntu).
- Not seen: a real antivirus, a company's network, and a Linux other than CI's Ubuntu.
- The pages of videos are read by yt-dlp, which has lists of its own: they are a ticket of their own. _Amended by #938, 30 December 2026, the owner's:_ yt-dlp trusts its own list and the computer's too, both, in each of the two ways it connects ([ADR 0009](./0009-the-video-of-a-page.md), point 3). It is given the computer's whole list, look-alikes included: it accepts them.
