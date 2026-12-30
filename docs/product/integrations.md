# Scia — integrations

Every site, service and program Scia reaches beyond the host of a link it was given, and what each one adds. One row per integration. **A PR that adds one, or changes what one does, changes its row here, and the line of [vision.md](./vision.md) ("It collects nothing") that says whom Scia talks to and what it sends.** That line is where what each host is sent is written; this file does not repeat it. What was seen of each, and how: [evidence.md](./evidence.md). The order of the work: [roadmap.md](./roadmap.md).

Every integration keeps to "Respect the hosts", the principle as the root [`CLAUDE.md`](../../CLAUDE.md) states it, whole: what it lets Scia fetch, a debrid service among it, and what it forbids.

## Services the person connects

A service is connected once, in Settings: with a code confirmed on the service's own site, or with the key of the account. Its key is kept where the system protects it ([ADR 0004](../adr/0004-the-key-of-a-service.md), [ADR 0023](../adr/0023-a-key-said-kept-once-it-can-be-read-back.md)).

### AllDebrid

What it adds:

- A file host's link unlocked into a direct link, and downloaded like one.
- That link named by its file while it is only ready, copied to the clipboard or added without starting: AllDebrid is asked what the link is the moment it is taken, one request for each link, also for one the person never starts; nothing is unlocked and no traffic is used (#296, #805).
- That link unlocked again when it expires on the way.
- A file host's folder, or a protector's or a shortener's link, opened into its files through AllDebrid's redirector: a row with every file ticked, and the files left ticked downloaded into a folder named after the link (#181). A folder copied while the service is connected is offered "Ready", and opens into its files at Start. A folder of more than 1,000 files offers its first 1,000, and its row says how many were left out.
- A pasted magnet fetched by the service, its files downloaded in their folders — a magnet of one file straight into the download folder (#150). The field names magnets while the service is connected.
- A `.torrent` file dropped on the window, chosen from the page below (#597), or opened with Scia from the system (#598), fetched as a magnet is.
- The account's magnets on a page of their own, in three groups: ready, being fetched, failed. A ready one is downloaded from there (#592), a failed one started again, and any that is not in Scia's list deleted from the account, at a second press (#594); several rows of the page at once, the saved links too (#596). "Remove" in the list leaves the account as it is.
- Until when the account is premium, and what is left today at each file host AllDebrid limits by the day, in traffic or in downloads: said at the top of that page, asked when it opens, when Settings closes, and every five minutes while it is shown (#593).
- The links saved on the account, on that page: downloaded as if pasted, deleted at a second press, and saved from a field of its own, which downloads nothing (#595). They are asked for when the page opens, when Settings closes, and after a change made there. A link saved there stays when it is downloaded.
- A magnet copied to the clipboard sent at once while "Take links from the clipboard" is on (ADR 0017), and one right-clicked in the browser on the picture that stands for it (#769), or clicked there where Scia is the program of magnets (#777).
- With no service connected, its public list of file hosts says which links need one.

ADRs: [0005](../adr/0005-a-service-resolves-a-link.md), [0006](../adr/0006-a-file-host-without-a-service.md), [0012](../adr/0012-links-taken-from-the-clipboard.md), [0013](../adr/0013-a-key-that-arrives-by-a-code.md), [0014](../adr/0014-magnets-through-a-service.md), [0016](../adr/0016-the-magnets-of-the-account.md), [0017](../adr/0017-a-magnet-taken-from-the-clipboard.md), [0022](../adr/0022-a-direct-link-that-expires.md), [0025](../adr/0025-a-link-that-opens-into-several-files.md), [0032](../adr/0032-the-alldebrid-page.md), [0033](../adr/0033-torrent-files-opened-from-the-system.md), [0041](../adr/0041-magnets-opened-from-the-system.md).

**State:** written and held by specs. The owner's account was tried on Linux (below); a file host's folder, a protector's link and a shortener's were not (#334). How each piece was seen, by piece ([evidence.md](./evidence.md), M3):

| Seen in the real app, against a simulated service                                                                                                                                                                                                                                                                                                                         | Held by specs or CI's E2E only, never seen in the app                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| The connection by a key (#47) and by a code (#136); the unlocking of a pasted link (#48); a file host without a service (#49); a pasted magnet (#137); the magnets of the account (#138); a link that expires on the way (#180); a magnet from the clipboard (#139); a link that opens into several files (#181); the notifications of a code confirmed or refused (#286) | A key read back after a kill (#69, CI's E2E); a code confirmed after Settings closed (#286, specs and CI's E2E) |

**The real service:** tried once with a real account, on 20 November 2026. A link was recognised and unlocked, and downloaded at up to 141 MB/s, but none of three runs finished: the direct link answered parts of the file with 204. Scia was mended for what it met. A magnet of the account's was downloaded to its end by the owner on Linux, on 25 December 2026, with `v1.0.0-beta.98` (#138). On 26 December 2026, on Linux, with the owner's account: a file host's link and three magnets downloaded to their end, and the account's page used ([evidence](./evidence.md#alldebrid-with-the-owners-account)). How the real service answers a file host's folder is still to be seen: its documentation says the redirector opens the links of "a redirector or link protector", and lists 1fichier, mega and the like among them, but never says it opens a folder ([ADR 0025](../adr/0025-a-link-that-opens-into-several-files.md)).

## Readers of pages

A link whose host answers a web page, or refuses Scia with a 403, a 412, a 429 or a redirect without end (#869), is read for what it plays or lists. The reader runs on this computer, and the engine downloads what it found, as any file. A reader's own requests can reach hosts the person never named: yt-dlp asks the page's site, and whatever that site's reader asks in turn to find the video ([ADR 0009](../adr/0009-the-video-of-a-page.md), "Against the vision").

### yt-dlp (shipped)

What it adds: the video a page plays, on the sites yt-dlp has a reader of its own for (never its generic one). Scia takes the best it can fetch:

- one file;
- an HLS stream, made into an mp4, also when its sound is in a stream of its own, as on SVT Play (#877);
- a picture and its sound offered apart, joined into one mp4 — and, when Scia refuses to join the two files it fetched, its best other version, in the same run (#241, #806);
- any of these from a site that signs its files with a visitor's cookie, when yt-dlp names that cookie for the video's address, as niconico's (#882).

And the title of a video's page taken from the clipboard, or added without starting (#757), read the moment it is taken, for that title alone, so that its "Ready" row names the video instead of its address: the same request a Start would make, before any Start and also for a video the person never starts, and once more when the site was busy or did not answer in time ([ADR 0012](../adr/0012-links-taken-from-the-clipboard.md), amended by #285 and #399).

A page the site shows only to a signed-in person — a login wall, an age check — fails with a sentence that says so, and Scia signs in to none of them; of a site that asks for a check that tells a program from a person, as YouTube asked CI's runners (#399) and the owner's computer behind a VPN — with the VPN off it downloaded, 27 December 2026 —, the row says that it took Scia for a robot (#639), and Scia solves none; a rate limit reads as a busy site (#208). Of Instagram, TikTok, Facebook and X, such a page is read once more with the session the person handed over, when they did ([ADR 0034](../adr/0034-the-session-of-a-site.md), #673).

A page that lists videos — a playlist, a channel — is not downloaded yet (#8): its row says so under the list's title, and its site is asked for the beginning of the list alone (#652). A list of Instagram's is still read whole.

No ffmpeg. yt-dlp is kept up to date by Scia from its signed releases.

ADRs: [0009](../adr/0009-the-video-of-a-page.md), [0010](../adr/0010-a-stream-made-into-an-mp4-inside-scia.md), [0011](../adr/0011-yt-dlp-kept-up-to-date.md), [0021](../adr/0021-picture-and-sound-joined-into-one-mp4.md), [0012](../adr/0012-links-taken-from-the-clipboard.md), [0030](../adr/0030-a-video-asked-in-the-ranges-its-reader-names.md). Issues: #89, #97, #98, #99, #100, #241, #208, #285, #399, #421, #877, #882.

**State:**

- **One file** (#97): seen in the real app with a video of archive.org. Other sites were not tried.
- **Streams** (#98), **picture and sound** (#99) and **a join refused falling back** (#241): held by specs against local hosts. A stream of Dailymotion, and YouTube's picture and sound joined, were seen on Windows, in [the trial machine](./evidence.md#seen-on-windows-in-a-trial-machine), and on Linux ([evidence](./evidence.md#the-video-of-one-page)); a join refused is held by specs alone, which are enough (the owner, 25 December 2026).
- **Files signed with a visitor's cookie** (#882): held by specs against local hosts — one file, a picture and a sound, an encrypted stream, a redirect, a restart, cookies that expire — and seen on a public video of niconico, with no account, in the built app, not packaged, on Windows ([evidence](./evidence.md#the-video-of-one-page)). No other site was tried, nor Linux.
- **The update of yt-dlp** (#100): seen in the real app against a local host that publishes a release again under a newer name. A real release was taken by the installed app on Windows, in [the trial machine](./evidence.md#seen-on-windows-in-a-trial-machine).
- **A video asked in the ranges its reader names** (#421, [ADR 0030](../adr/0030-a-video-asked-in-the-ranges-its-reader-names.md)): held by specs against local hosts, and seen on a real YouTube video on Linux, by the engine run under Node: 55–68 MiB/s on a line of 50–58 MiB/s, where it got 17.1 MiB/s before. In the packaged app it was seen on Windows, in [the trial machine](./evidence.md#seen-on-windows-in-a-trial-machine), and on Linux by a script, on `v1.0.0-beta.101` ([evidence](./evidence.md#the-video-of-one-page)).
- **The title of a ready row** (#285): held by specs against a stand-in for yt-dlp, and the row by CI's E2E suite on the built app, from a state that holds a title. How the shipped build prints a title was seen in a run of it on a page's description saved as a file, with nothing asked of the network. A real YouTube title was seen on Linux, read by the engine under Node 2 s after it was offered (#399). On Windows the owner saw the address until Start; the title now has a read's time and a second try (#399), and on Windows it was seen in [the trial machine](./evidence.md#seen-on-windows-in-a-trial-machine).
- **TikTok** (#208): from Italy every video page asks a visitor with no session to sign in, in yt-dlp 2026.11.23 and in a browser alike (measured 2 December 2026); the row says so, held by specs on yt-dlp's words. TikTok's embed player is not read in place of the page (the owner's decision, [decisions.md](./decisions.md#2-december-2026)); yt-dlp does not read TikTok's picture posts. A session is #210.
- **Reddit** (#687): the extension lists the posts of a feed and sends the address of a video's post, read by yt-dlp, or of a picture's file. The list was seen on Reddit itself by the owner, on 28 December 2026; a video's download from there was not, and it may ask a reader for an account, and Scia hands it none ([ADR 0037](../adr/0037-the-posts-of-a-feed.md)).
- **LinkedIn** (#929): the video of a public post, by any address of it, in the feed too with the extension. Read by a reader of Scia's own from the post's page, one file up to 720 lines, with no account ([ADR 0042](../adr/0042-the-posts-of-linkedin.md)); a post shown to signed-in people alone fails and says so. Held by specs. On 30 December 2026 the reader read three public posts under Node on Windows, and in the owner's feed 47 items of 48 gave their number, the other being a suggestion; seven videos of it were all shown to nobody signed in, six of them with their files. The built extension was tried in Brave against a made-up feed. A download from the feed itself was not seen yet.
- **Instagram's stories** (#210, #696): one story by its address, or all those of a person now, a video or a picture, read by a reader of Scia's own from the story's page, with the session the person handed over ([ADR 0034](../adr/0034-the-session-of-a-site.md), point 12). Held by specs, and seen against Instagram itself on 28 December 2026: the reader alone, under Node on Linux, with the owner's session, read stories of several people, videos at 720 × 1280 and pictures at 1206 × 2144, and their files were given without the session. Twice an address was said not to be shown, its page not listing that story: why is not known. Not seen in the packaged app, nor on Windows. The highlights of a profile are not read.
- **Instagram** (#208): a public video post, and a post that is a picture (#451) — its picture at its largest, yt-dlp told `--ignore-no-formats-error` for Instagram's pages alone ([ADR 0009](../adr/0009-the-video-of-a-page.md), "Amendment — the picture of a post") — each named after its caption's first line; held by specs, and a picture post and a reel seen downloaded on Linux in the built app on 2 December 2026. A copied post is offered "Ready" as a reel is ([ADR 0012](../adr/0012-links-taken-from-the-clipboard.md)). A post of several items downloads each item into a folder named after the post, numbered by its place ([ADR 0009](../adr/0009-the-video-of-a-page.md), "Amendment — a post of several items"), held by specs; a carousel of two pictures seen on Linux in the built app on 2 December 2026 ([evidence](./evidence.md#the-video-of-one-page), #453). A post Instagram shows only to signed-in people says so, held by specs on yt-dlp's words; yt-dlp gives the same empty answer when its reader of Instagram breaks on a public post, which then reads as a sign-in too until yt-dlp is mended. A private account's post says the site will not show it here. A session is #210.

### Bunkr's albums (Scia's own)

What it adds: every file of a public album, into a folder named after the album, each file a download of its own — resumable, under the speed limit. A file's page pasted by itself is downloaded the same way. Its domains are kept as data in one list. No second program is shipped, and no service is asked about a Bunkr link.

ADR: [0024](../adr/0024-a-bunkr-album-read-by-scia.md), and its amendment. Issues: #228, #266, #398.

**State:** held by specs, and by CI's E2E suite on the built app, against a local host that answers as Bunkr does. Seen against the real Bunkr: a public album of 65 files downloaded whole in the built app on a Mac (#398), and one of four videos in the packaged app on Linux and on Windows, in [the trial machine](./evidence.md#seen-on-windows-in-a-trial-machine) (#266). The album and file pages are read as gallery-dl's public source reads them. Each file's link is asked as Bunkr's own download page asked it on 27 November 2026: its API, then a signing service for the link, which Bunkr's file servers ask for ([evidence.md](./evidence.md#a-bunkr-album)). The link lasts two hours: a download that takes longer asks for another by itself and goes on from its bytes (#646), held by specs and not seen against the real Bunkr.

### Files shared on Google Drive (Scia's own)

What it adds: a file of Google Drive shared with anyone who has the link, fetched from the address Google gives it, with its own name, resumable. No Google account is used, no page is read and no service is asked. A folder of Drive, and Google's documents, sheets and slides, are not downloaded.

ADR: [0038](../adr/0038-a-file-shared-on-google-drive.md). Issue: #691.

**State:** held by specs against a local host. A public file was seen downloaded whole from Google by the built engine under Node, on Linux; a file that is not shared was seen refused. The page Google answers when too many people downloaded a file was not seen.

### Images shown by Reddit (Scia's own)

What it adds: a link `reddit.com/media?url=…`, the page Reddit sends a browser to when it opens one of its images, is added as the image itself, whose address is in the link. Only an address of Reddit's own image hosts is taken (`i.redd.it`, `preview.redd.it`, `external-preview.redd.it`). The page is not asked: it answers a check for browsers, which Scia does not solve. No account is used and no service is asked for the image's address.

Issue: #895.

**State:** held by specs. On 30 December 2026 Reddit's image hosts were seen sending `Accept: text/html` to that page, and answering `Accept: */*`, which Scia sends, themselves. A real image was not seen downloaded from such a link.

## What Scia asks of GitHub

| What                                                              | Why                                                               | ADRs                                                                                                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| This repository's releases, read by the installed app             | Scia updates itself                                               | [0007](../adr/0007-automatic-updates.md), [0015](../adr/0015-a-restart-to-install-an-update.md), [0029](../adr/0029-scia-updates-itself-on-linux.md) |
| yt-dlp's releases (`github.com/yt-dlp/yt-dlp`), their signed sums | The shipped yt-dlp is brought up to date, while nothing downloads | [0011](../adr/0011-yt-dlp-kept-up-to-date.md)                                                                                                        |

How often each is asked, and with what: [vision.md](./vision.md), "It collects nothing".

## The program that reads the clipboard on Wayland

| What                                                                     | Why                                                                                                                 | ADR                                                   |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `wl-paste` (the package `wl-clipboard`), on Linux with a Wayland desktop | "Take links from the clipboard" sees a link copied while another window is in use, where the desktop lets it (#583) | [0012](../adr/0012-links-taken-from-the-clipboard.md) |

It runs only while that setting is on, reaches no network, and ends with Scia. The other programs of the system Scia runs, for its sandbox, its tray and its updates on Linux, are in ADRs [0027](../adr/0027-scia-on-linux-its-packages-and-their-sandbox.md), [0028](../adr/0028-the-tray-asked-of-the-session-bus.md) and [0029](../adr/0029-scia-updates-itself-on-linux.md).
