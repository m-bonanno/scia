<p align="center">
  <img src="apps/desktop/assets/icon.svg" width="88" height="88" alt="">
</p>

<h1 align="center">Scia</h1>

<p align="center">
  <b>A download manager for Windows and Linux.</b><br>
  Paste a link, and Scia fetches it over several connections, resumes it if it breaks, and asks nothing else of you.
</p>

<p align="center">
  <a href="https://github.com/m-bonanno/scia/releases/latest"><b>Download</b></a> ·
  <a href="docs/product/roadmap.md">Roadmap</a> ·
  <a href="https://github.com/m-bonanno/scia/issues/new?template=bug.yml">Report a bug</a> ·
  <a href="#support">Support</a>
</p>

<p align="center">
  <a href="https://github.com/m-bonanno/scia/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/m-bonanno/scia?sort=semver&label=release"></a>
  <a href="https://github.com/m-bonanno/scia/actions/workflows/release.yml"><img alt="The release pipeline on develop" src="https://img.shields.io/github/actions/workflow/status/m-bonanno/scia/release.yml?branch=develop&label=release%20pipeline"></a>
  <a href="LICENSE"><img alt="Licence: MIT" src="https://img.shields.io/github/license/m-bonanno/scia?label=licence"></a>
  <a href="https://github.com/sponsors/m-bonanno"><img alt="Sponsor on GitHub" src="https://img.shields.io/badge/sponsor-on%20GitHub-ea4aaa?logo=githubsponsors"></a>
</p>

<p align="center">
  <img alt="Scia at work: three links pasted at once, each file arriving over several connections until all three are done" src="docs/design/scia-at-work.gif#gh-dark-mode-only">
  <img alt="Scia at work: three links pasted at once, each file arriving over several connections until all three are done" src="docs/design/scia-at-work-light.gif#gh-light-mode-only">
</p>

## What it does

### Downloads that hold

- ⚡ **Several connections at once** for any http or https link, wherever they make it faster.
- ⏯️ **Pause and resume**, one download or all of them at once, also after Scia was closed and opened again.
- 🚦 **A queue**: how many downloads at once, how many connections each at most, and one speed limit for all. "Start now" on a queued download sends back the one started last.
- 🔎 **Search** the list by name, and see one kind of file alone.
- 🌐 **By site**: the sites your downloads come from are chips above the list; press one to see, pause or clear its downloads alone.
- 🧹 **Clear completed**: every completed download off the list at once, or those a search, a kind or a site keeps, its file left on the disk; a link's files only once all of them are completed, unless a search or a kind shows some of them alone.
- 🗑️ **Move to trash**: a finished download's file goes to the system's trash, and its row leaves the list.
- ☑️ **Several rows at once**: select them with a click, Ctrl or Shift, a drag, or the keys — Space, Shift+↑ / ↓, Ctrl+A, Escape — then start, pause, resume or retry them in one press, or remove them in two; Ctrl+C copies their names. The list is one Tab stop, walked with the arrow keys.

### Videos, services and albums

- 🎬 **The video a page plays**, read by yt-dlp: one file, an HLS stream, or a picture and its sound joined into one mp4. An Instagram post that is a picture downloads its picture, and one of several pictures and videos downloads them all into a folder.
- 🔗 **AllDebrid**, connected with a code or a key: file hosts' links and folders, magnets and `.torrent` files — dropped on the window, or opened with Scia from the file manager, where "Open with" lists it and your torrent client stays the one they open with, until you choose; on Windows a magnet clicked in the browser opens in Scia too, where no other program has them — and the magnets of your account.
- 🖼️ **Bunkr albums**, every file into a folder named after the album.
- 📂 **A link of several files is one row**: a magnet, the files chosen from a host's folder or an album, opened into its files when you want them, and paused, resumed, retried or removed as one.
- 📋 **Links to files and videos you copy**, once "Take links from the clipboard" is on in Settings, wait in the list as "Ready": a video's page under its title and, with AllDebrid connected, a file host's link under its file's name. On a Wayland desktop, a link copied while another window is in use is taken with `wl-clipboard` installed: apt installs it with the `.deb`, and the AppImage uses your system's. Without it, on GNOME (Ubuntu's own desktop), which lets no app do this, and on KDE Plasma 6.5 or later with a `wl-clipboard` older than 2.3, as on Ubuntu 26.04, the last link you copied is taken once you are back in Scia.

### On your desktop

- 🖥️ **The system tray**: close the window, and Scia asks whether to minimize it, stay in the tray, where the downloads go on, or quit; it can remember your answer, and Settings changes it. Where the desktop draws no tray, as GNOME as installed, the tray is not offered.
- 🔔 **Notifications** when a download completes or fails while you are in another window.
- 🎨 **Ten colour themes**, each light and dark, following the system.
- 🛡️ **Downloads marked as from the network** (Windows), and a second press to run a program.
- 🔄 **Updates itself** from this repository's releases, without stopping a download.

> [!NOTE]
> All of it is held by tests, and most of it was seen in the running app, on Windows 11, on Linux (Pop!_OS, COSMIC) or on both. The AppImage was also started and used on Fedora with GNOME, where a click on the tray or on a notification does not always bring the window forward (#697). Other Linux desktops have not been seen: there, the AppImage and the `.deb` are tried by CI alone, on Ubuntu. The browser extension that hands Scia links is neither tried in a browser nor published. What was seen of each feature, how, and what was not: [`docs/product/evidence.md`](docs/product/evidence.md). What comes next: [`docs/product/roadmap.md`](docs/product/roadmap.md).

## Get it

Take the package for your system from the [latest release](https://github.com/m-bonanno/scia/releases/latest): on Windows the installer, `Scia-Setup-<version>.exe`; on Linux the AppImage, `Scia.AppImage`, or the `.deb`, `Scia-<version>.deb`. A release shows its notes first, and its packages a few minutes later, once each has been installed and tried on a test machine. If that try fails, that system's package is missing from the release until a new one is built and passes it, or a later release brings one.

> [!WARNING]
> The packages are not signed, so Windows warns before running the installer. Download them only from this repository's Releases page, and run them only if you trust them.

- **Betas.** "Beta versions" in Settings, off by default, also takes the versions that come before a stable one; each is on the [Releases page](https://github.com/m-bonanno/scia/releases). With it off, a beta you installed updates to the next stable release.
- **Windows and Linux; macOS later.** On Linux (x64), on Ubuntu or Debian install the `.deb` with `sudo apt install ./Scia-<version>.deb`; elsewhere make the AppImage executable, `chmod +x Scia.AppImage`, and run it. Both update themselves, the `.deb` asking your password at each update. Where the system does not let the AppImage use Chromium's sandbox — Ubuntu 24.04 and later, by default — it does not start, says why and points to the `.deb`.
- **Going back.** On Windows, from `v1.0.0-beta.26` on, an installer older than the Scia installed refuses to run over it; one released before has no such check. Uninstall Scia first: your downloads and settings stay. On Linux, apt names an older `.deb` a downgrade and asks before installing it, and an older AppImage simply replaces the file; going back on Linux has not been tried. An older Scia updates itself again when you quit it, and no setting turns that off.

### Build from source

Node 24 or later.

```bash
npm ci          # install, and wire the git hooks
npm start       # build everything, then start the app on a scratch profile
npm run dist    # build the installer for this system
```

`npm run dev` serves the engine and the interface to a browser tab instead, on http://localhost:5173. How the project is worked on: [`CONTRIBUTING.md`](CONTRIBUTING.md) and the runbooks of [`docs/development/`](docs/development/). The architecture decisions: [`docs/adr/`](docs/adr/).

## Integrations

Scia downloads from the hosts of the links you give it, and from the servers those lead to for the files themselves. Beyond them, it reaches only these:

- **AllDebrid**, once you connect it in Settings. Its key is kept where the system protects it. Scia sends it file hosts' links and folders, protectors' and shorteners' links, magnets and `.torrent` files, and no other link of yours; their files come from its servers. With the clipboard on, a file host's link you copy is sent at once for its file's name, even if you never start it. Connecting with a code asks it for a code, with no key, then every five seconds whether you confirmed it on its site. Otherwise, with no service connected, Scia asks it only for its public list of file hosts, with no key and nothing of your links.
- **yt-dlp**, shipped with Scia, reads a video's page on its site, and whatever that site's reader asks in turn. Scia downloads the video from the servers its answer names. With the clipboard on, a video's page you copy is read for its title at once, even if you never start it.
- **Bunkr**, read by a reader of Scia's own: its pages, the API of its download page, its signing service, and the file servers the API names.
- **GitHub**, for Scia's updates and yt-dlp's.

What each one adds, what it is sent, and how far it was seen: [`docs/product/integrations.md`](docs/product/integrations.md). Scia collects nothing.

## Support

Scia is free. If it is useful to you, you can support it through [GitHub Sponsors](https://github.com/sponsors/m-bonanno) or on [Ko-fi](https://ko-fi.com/notsosnake), which takes one-off gifts by PayPal or card. "Support Scia" in Settings opens the Ko-fi page in your browser; Scia itself sends nothing.

## Contributing

The help Scia needs most takes no code: try a beta and say what you saw, report a bug, or propose a feature. Every change starts as an issue, opened with a form, and the team opens the pull request that closes it: [`CONTRIBUTING.md`](CONTRIBUTING.md) says how, and what happens to your issue. A security problem is reported privately: [`SECURITY.md`](SECURITY.md). How the team works: [`git-flow.md`](docs/development/git-flow.md), [`review-flow.md`](docs/development/review-flow.md), [`release-flow.md`](docs/development/release-flow.md).

## Licence

[MIT](LICENSE). The installer also carries yt-dlp's own build, unchanged, under its licence: [`apps/desktop/third-party/yt-dlp`](apps/desktop/third-party/yt-dlp/README.txt); the engine bundles mux.js, under the Apache License 2.0: [`apps/desktop/third-party/mux.js`](apps/desktop/third-party/mux.js/README.txt); and the interface is built with [ViraUI](https://viraui.dev), which is proprietary and free to use, not MIT: [`apps/desktop/third-party/viraui`](apps/desktop/third-party/viraui/README.txt). Its fonts, [Geist](apps/desktop/third-party/geist/README.txt), [IBM Plex Sans](apps/desktop/third-party/ibm-plex-sans/README.txt), [Inter](apps/desktop/third-party/inter/README.txt) and [Oxanium](apps/desktop/third-party/oxanium/README.txt), are under the SIL Open Font License 1.1. The licences of every library bundled in Scia are in its folder, `resources/third-party`.
