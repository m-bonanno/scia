// A stand-in for yt-dlp in the specs of its adapter: it answers by the address it is given. Its
// first argument is a file it writes what it was given into — its arguments, its environment and
// its process id — since the adapter hands it no environment of the spec's. Like yt-dlp's builds,
// it unpacks itself into its TEMP first, and leaves that there when it is stopped.
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const [given, ...args] = process.argv.slice(2);
if (process.env.TEMP) {
  mkdirSync(join(process.env.TEMP, '_MEI1'), { recursive: true });
  writeFileSync(join(process.env.TEMP, '_MEI1', 'python.dll'), 'unpacked');
}
// Written beside and renamed into place: a spec that sees the file reads it whole, also when the
// process is ended a moment after it began to write (#165). Stand-ins started together share one
// file: each writes beside it under a name of its own, and one whose rename loses to another's —
// on Windows `EPERM`, two processes replacing one file at once — drops its own and leaves theirs,
// which is whole too (#306). So does one whose own is held by an antivirus (`EBUSY`). It cannot tell
// theirs from an earlier run's: a spec that asks who wrote the file, by its `pid`, removes the one
// of the run before.
const writeWhole = (path, text) => {
  const beside = `${path}.${process.pid}.tmp`;
  writeFileSync(beside, text);
  try {
    renameSync(beside, path);
  } catch (error) {
    if (!['EPERM', 'EBUSY'].includes(error.code) || !existsSync(path)) throw error;
    try {
      rmSync(beside, { force: true });
    } catch {
      // Still held: it leaves with the spec's folder.
    }
  }
};
// The session it was handed: what its file holds, who may read it. Like yt-dlp, it writes back.
const cookieFile = args.includes('--cookies') ? args[args.indexOf('--cookies') + 1] : undefined;
const session =
  cookieFile === undefined
    ? undefined
    : { text: readFileSync(cookieFile, 'utf8'), mode: statSync(cookieFile).mode & 0o777 };
if (cookieFile !== undefined) writeFileSync(cookieFile, 'written back');
// The list of certificates it was handed, read as yt-dlp reads it: from its own folder.
const certificateFile = process.env.SSL_CERT_FILE;
const certificates =
  certificateFile === undefined
    ? undefined
    : {
        text: readFileSync(certificateFile, 'utf8'),
        mode: statSync(certificateFile).mode & 0o777,
      };
writeWhole(
  given,
  JSON.stringify({
    args,
    env: process.env,
    pid: process.pid,
    session,
    cwd: process.cwd(),
    certificates,
  }),
);
const url = args.at(-1) ?? '';
const fail = (message) => {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(1);
};
const COOKIES =
  'Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies';
const YOUTUBE_COOKIES =
  'Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  for tips on effectively exporting YouTube cookies';
const hang = () => setTimeout(() => undefined, 60_000);

// Asked for the title alone (`--print %(title)j`, #285), it prints what the shipped build prints,
// seen in a run of it on an info file: the title as JSON, every character past ASCII escaped, on
// a line of its own — one for each video of a list — and a title of its own making when the site
// gives none. What is no JSON object is written as it stands.
if (args.includes('--print')) {
  const write = process.stdout.write.bind(process.stdout);
  const asAscii = (title) =>
    JSON.stringify(title).replace(
      /[^\x20-\x7e]/g,
      (char) => `${String.fromCharCode(92)}u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
  process.stdout.write = (text) => {
    let info;
    try {
      info = JSON.parse(text);
    } catch {
      return write(text);
    }
    const entries = info._type === 'playlist' ? (info.entries ?? []) : [info];
    // Each `--print` template, as the shipped build prints it: `%(.{title,…})j` those fields of
    // each video as one object, `%(title)j` the title alone; one that begins `playlist:` once for a
    // list, after its videos, and never for one video.
    const templates = args.flatMap((arg, at) => (args[at - 1] === '--print' ? [arg] : []));
    const line = (template, entry) => {
      const fields = /^%\(\.\{([\w,]+)\}\)j$/.exec(template)?.[1];
      return fields === undefined
        ? asAscii(entry.title ?? 'example video #v1')
        : `{${fields
            .split(',')
            .filter((field) => entry[field] !== undefined)
            .map((field) => `"${field}": ${asAscii(entry[field])}`)
            .join(', ')}}`;
    };
    const ofVideos = templates.filter((template) => !template.startsWith('playlist:'));
    const ofList = templates.flatMap((template) =>
      template.startsWith('playlist:') ? [template.slice('playlist:'.length)] : [],
    );
    const lines = [
      ...entries.flatMap((entry) => ofVideos.map((template) => line(template, entry))),
      ...(info._type === 'playlist' ? ofList.map((template) => line(template, info)) : []),
    ];
    return write(lines.map((text) => `${text}\n`).join(''));
  };
}

const format = (overrides) => ({
  format_id: 'f',
  url: 'https://cdn.example/f.mp4',
  protocol: 'https',
  ext: 'mp4',
  vcodec: 'avc1',
  acodec: 'mp4a',
  height: 720,
  ...overrides,
});

const video = {
  _type: 'video',
  id: 'v1',
  title: 'A video',
  // A description, which names no page of a site but a post's (#451).
  description: 'What the uploader wrote\nabout it',
  extractor: 'example',
  extractor_key: 'Example',
  formats: [
    format({
      format_id: 'low',
      url: 'https://cdn.example/low.mp4',
      height: 360,
      http_headers: { 'User-Agent': 'Agent/1' },
    }),
    format({
      format_id: 'high',
      url: 'https://cdn.example/high.mp4',
      height: 1080,
      http_headers: { 'User-Agent': 'Agent/1', Referer: 'https://site.example/' },
      // The size yt-dlp asks a YouTube format in, as the shipped build gives it (#421).
      downloader_options: { http_chunk_size: 10485760 },
    }),
  ],
};

// A post of Instagram (#451), as the shipped build 2026.11.23 printed one on 2 December 2026, its
// ids, user, caption and addresses made up. A picture has no format and its picture in every size
// as thumbnails, smallest first; yt-dlp prints it only when told to ignore that no format was
// found, and stops otherwise.
const thumbnailsOf = (name) =>
  ['s150x150', 's640x640', 'full'].map((size, id) => ({
    url: `https://scontent.example/v/t51/${name}?stp=dst-jpg_e35_${size}`,
    id: String(id),
  }));
const post = (overrides) => ({
  _type: 'video',
  id: 'DxAmpleId01',
  title: 'Video by someone',
  description: '\n Sunset over the bay 🌅\nSecond line\n\n#sky',
  channel: 'someone',
  extractor: 'Instagram',
  extractor_key: 'Instagram',
  http_headers: { Referer: 'https://www.instagram.com/' },
  formats: [],
  thumbnails: thumbnailsOf('photo_n.jpg'),
  ...overrides,
});
const toldNoFormats = args.includes('--ignore-no-formats-error');
const picture = (overrides) => {
  if (!toldNoFormats) fail('[Instagram] DxAmpleId01: There is no video in this post');
  process.stdout.write(JSON.stringify(post(overrides)));
};

// A post of several items, as the shipped build printed a carousel of two pictures on
// 2 December 2026, made up as `post` is, with a video item beside: one entry per item, each with
// its own id, place and caption; the post's own caption, user and title "Post by …".
// What the spec wrote beside the file of what was given, which it may write anew between two reads;
// `/answers-signed-in` with a session alone.
if (url.includes('/answers')) {
  if (url.includes('/answers-signed-in') && session === undefined)
    fail(`[Example] v1: Log in first. ${COOKIES}`);
  process.stdout.write(readFileSync(`${given}.answer`, 'utf8'));
} else if (url.includes('/instagram-carousel')) {
  if (!toldNoFormats) fail('[Instagram] DxAmpleId02: No video formats found!');
  const item = (place, overrides) =>
    post({ id: `DxAmpleItem${place}`, playlist_index: place, ...overrides });
  process.stdout.write(
    JSON.stringify({
      _type: 'playlist',
      id: 'DxAmpleId02',
      title: 'Post by someone',
      description: 'Golden hour 🌄\nOver the hills',
      channel: 'someone',
      extractor: 'Instagram',
      extractor_key: 'Instagram',
      http_headers: { Referer: 'https://www.instagram.com/' },
      entries: [
        item(1, { thumbnails: thumbnailsOf('one_n.jpg') }),
        item(2, {
          formats: [
            format({
              format_id: '1',
              url: 'https://cdn.example/two.mp4',
              vcodec: null,
              acodec: null,
              height: null,
            }),
          ],
          thumbnails: thumbnailsOf('cover_n.jpg'),
        }),
        item(3, { thumbnails: thumbnailsOf('three_n.bmp') }),
      ],
    }),
  );
} else if (url.includes('/instagram-list-of-odd-items')) {
  // Entries that say less than they should, or something else: one that is no object, one with
  // neither id nor place, one with a place that is none, and one of sound alone.
  process.stdout.write(
    JSON.stringify(
      post({
        _type: 'playlist',
        entries: [
          'not an entry',
          post({ id: undefined, playlist_index: undefined }),
          post({ id: 'DxAmpleItem3', playlist_index: 0 }),
          post({
            id: 'DxAmpleItem4',
            playlist_index: 4,
            formats: [
              format({
                url: 'https://cdn.example/a.m4a',
                ext: 'm4a',
                vcodec: 'none',
                acodec: 'mp4a',
              }),
            ],
          }),
        ],
      }),
    ),
  );
} else if (url.includes('/instagram-list-empty'))
  process.stdout.write(JSON.stringify(post({ _type: 'playlist', entries: [] })));
// A list of Instagram that is no post, read by another of its readers: a profile.
else if (url.includes('/instagram-profile'))
  process.stdout.write(
    JSON.stringify({
      _type: 'playlist',
      title: 'someone',
      extractor_key: 'InstagramUser',
      entries: [post({ id: 'DxAmpleItem1' }), post({ id: 'DxAmpleItem2' })],
    }),
  );
// Another site's page that hands Instagram's reader a post of two items.
else if (url.includes('/embeds-a-post')) {
  const entries = ['DxAmpleItem1', 'DxAmpleItem2'].map((id) => post({ id }));
  const asked = args.includes('--playlist-items') ? entries.slice(0, 1) : entries;
  process.stdout.write(JSON.stringify(post({ _type: 'playlist', entries: asked })));
}
// Lines of a post's items with no line of the post itself after them, as `POST_NAMING` prints
// them: the last names an item, not the post. And a last line that is no object.
else if (url.includes('/instagram-two-lines'))
  process.stdout.write(
    '{"title": "One", "extractor_key": "Instagram", "_type": "video"}\n{"title": "Two", "extractor_key": "Instagram", "_type": "video"}\n',
  );
else if (url.includes('/instagram-last-line-no-object'))
  process.stdout.write('{"title": "One", "extractor_key": "Instagram", "_type": "video"}\n"Two"\n');
else if (url.includes('/instagram-picture-odd'))
  picture({ thumbnails: thumbnailsOf('photo_n.bmp') });
else if (url.includes('/instagram-picture-silent'))
  picture({ description: undefined, thumbnails: [] });
// A post with no caption: Instagram's reader prints no description; with no user either, nothing
// names it but yt-dlp's title.
else if (url.includes('/instagram-picture-uncaptioned')) picture({ description: undefined });
else if (url.includes('/instagram-picture-nameless'))
  picture({ description: undefined, channel: undefined });
// A caption of blank lines names nothing.
else if (url.includes('/instagram-picture-blank')) picture({ description: ' \n ' });
// Thumbnails whose address is not one Scia fetches, or no address at all; and one over http.
else if (url.includes('/instagram-picture-data'))
  picture({ thumbnails: [{ url: 'data:image/jpeg;base64,AAAA', id: '0' }] });
else if (url.includes('/instagram-picture-garbled'))
  picture({ thumbnails: [{ url: 'not an address', id: '0' }] });
else if (url.includes('/instagram-picture-plain'))
  picture({ thumbnails: [{ url: 'http://scontent.example/v/t51/photo_n.jpg', id: '0' }] });
else if (url.includes('/instagram-picture')) picture({});
else if (url.includes('/instagram-silent-video'))
  process.stdout.write(
    JSON.stringify(
      post({ formats: [format({ url: 'https://cdn.example/silent.mp4', acodec: 'none' })] }),
    ),
  );
// A video post: its formats as yt-dlp gave a public reel's, mp4 with no codec named and no height
// beside DASH pictures in VP9 and a sound; and a cover as thumbnails, which is not the video.
else if (url.includes('/instagram-video'))
  process.stdout.write(
    JSON.stringify(
      post({
        description: 'Dancing with the class',
        formats: [
          format({
            format_id: 'dash-a',
            url: 'https://cdn.example/a.m4a',
            ext: 'm4a',
            vcodec: 'none',
            acodec: 'mp4a.40.5',
            height: null,
          }),
          ...['1', '2', '3'].map((id) =>
            format({
              format_id: id,
              url: `https://cdn.example/${id}.mp4`,
              vcodec: null,
              acodec: null,
              height: null,
            }),
          ),
          format({
            format_id: 'dash-v',
            url: 'https://cdn.example/v.mp4',
            vcodec: 'vp09.00.31.08',
            acodec: 'none',
            height: 1280,
          }),
        ],
        thumbnails: thumbnailsOf('cover_n.jpg'),
      }),
    ),
  );
// A video of another site that gives no format but a thumbnail: its thumbnail is not the video.
else if (url.includes('/thumbnail-alone'))
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Empty',
      formats: [],
      thumbnails: thumbnailsOf('cover.jpg'),
    }),
  );
else if (url.includes('/video')) process.stdout.write(JSON.stringify(video));
// Streams whose pieces are signed (#872): in a format, as Loom's, with a key signed apart, as
// SproutVideo's, or once for the page, as Screencastify's.
else if (url.includes('/signed')) {
  process.stdout.write(
    JSON.stringify({
      ...video,
      extra_param_to_segment_url: 'page=1',
      duration: 895,
      formats: [
        format({ url: 'https://cdn.example/a.m3u8', extra_param_to_segment_url: 'a=1' }),
        format({
          url: 'https://cdn.example/b.m3u8',
          extra_param_to_segment_url: 'b=1',
          extra_param_to_key_url: 'key=1',
        }),
        format({ url: 'https://cdn.example/c.m3u8' }),
        format({ url: 'https://cdn.example/d.m3u8', extra_param_to_segment_url: 7 }),
      ],
    }),
  );
} else if (url.includes('/one-url')) {
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'One',
      url: 'https://cdn.example/one.webm',
      ext: 'webm',
      protocol: 'https',
      height: 480,
      downloader_options: { http_chunk_size: 2097152 },
    }),
  );
} else if (url.includes('/sound-not-listed')) {
  process.stdout.write(
    JSON.stringify({
      ...video,
      formats: [format({ url: 'https://cdn.example/picture.mp4', acodec: 'none' })],
    }),
  );
} else if (url.includes('/odd')) {
  // What a site may say that no format of a video is.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Odd',
      formats: [
        format({ url: 'https://cdn.example/negative.mp4', height: -1 }),
        format({ url: 'https://cdn.example/half.mp4', height: 720.5 }),
        format({ url: 'https://cdn.example/huge.mp4', height: 1e300 }),
        format({ url: 'https://cdn.example/setup.exe', ext: 'exe' }),
        format({ url: 'https://cdn.example/maybe.mp4', has_drm: 'maybe' }),
        format({
          url: 'https://cdn.example/size-text.mp4',
          downloader_options: { http_chunk_size: '10485760' },
        }),
        format({
          url: 'https://cdn.example/size-zero.mp4',
          downloader_options: { http_chunk_size: 0 },
        }),
        format({
          url: 'https://cdn.example/size-negative.mp4',
          downloader_options: { http_chunk_size: -1 },
        }),
        format({
          url: 'https://cdn.example/size-half.mp4',
          downloader_options: { http_chunk_size: 1048576.5 },
        }),
        format({
          url: 'https://cdn.example/size-small.mp4',
          downloader_options: { http_chunk_size: 1048575 },
        }),
        format({
          url: 'https://cdn.example/size-least.mp4',
          downloader_options: { http_chunk_size: 1048576 },
        }),
        format({
          url: 'https://cdn.example/size-huge.mp4',
          downloader_options: { http_chunk_size: 1e300 },
        }),
        format({ url: 'https://cdn.example/options-text.mp4', downloader_options: 'fast' }),
        format({ url: 'https://cdn.example/options-empty.mp4', downloader_options: {} }),
        format({
          url: 'https://cdn.example/headers.mp4',
          http_headers: {
            'User-Agent': 'Agent/1',
            Range: 'bytes=0-1',
            Cookie: 'session=1',
            'Accept-Encoding': 'gzip',
            Host: 'elsewhere.example',
          },
        }),
      ],
    }),
  );
} else if (url.includes('/audio')) {
  // What the shipped build gives for an archive.org audio item: one mp3, its codecs not named.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'A track',
      formats: [
        { format_id: 'mp3', url: 'https://cdn.example/a.mp3', ext: 'mp3', protocol: 'https' },
      ],
    }),
  );
} else if (url.includes('/sound-only')) {
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'A track',
      formats: [format({ url: 'https://cdn.example/a.mp4', vcodec: 'none', height: null })],
    }),
  );
} else if (url.includes('/apart')) {
  // A picture and its sound offered apart, as a site of videos gives its best quality: the sound
  // in an m4a, its bitrate (`abr`, or `tbr` alone) and the preference of its language said.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Apart',
      formats: [
        format({
          url: 'https://cdn.example/sound.m4a',
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a.40.2',
          height: null,
          abr: 129.5,
          language_preference: 10,
        }),
        format({
          url: 'https://cdn.example/total.m4a',
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a.40.5',
          height: null,
          tbr: 48,
        }),
        format({
          url: 'https://cdn.example/odd.m4a',
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a.40.2',
          height: null,
          abr: -3,
          language_preference: 'first',
        }),
        format({
          url: 'https://cdn.example/sound.exe',
          ext: 'exe',
          vcodec: 'none',
          acodec: 'mp4a.40.2',
          height: null,
        }),
        format({
          url: 'https://cdn.example/picture.mp4',
          vcodec: 'avc1.640028',
          acodec: 'none',
          height: 1080,
        }),
      ],
    }),
  );
} else if (url.includes('/other-container')) {
  // Picture, in containers Scia does not list.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Elsewhere',
      formats: [
        format({ url: 'https://cdn.example/v.bin', ext: 'unknown_video' }),
        format({ url: 'https://cdn.example/v.ts', ext: 'ts' }),
      ],
    }),
  );
} else if (url.includes('/picture-in-sound')) {
  // A container of sound whose codec of picture the site names: a video, not sound alone.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Theora',
      formats: [format({ url: 'https://cdn.example/v.ogg', ext: 'ogg', vcodec: 'theora' })],
    }),
  );
} else if (url.includes('/capitals')) {
  // Containers as a site may spell them.
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'Capitals',
      formats: [format({ url: 'https://cdn.example/v.MP4', ext: 'MP4' })],
    }),
  );
} else if (url.includes('/mp3-in-capitals')) {
  process.stdout.write(
    JSON.stringify({
      _type: 'video',
      title: 'A track',
      formats: [
        { format_id: 'mp3', url: 'https://cdn.example/a.MP3', ext: 'MP3', protocol: 'https' },
      ],
    }),
  );
} else if (url.includes('/no-format-at-all')) {
  process.stdout.write(JSON.stringify({ _type: 'video', title: 'Empty', formats: [] }));
}
// A list not read flat is read a video at a time, and one that is refused fails it: seen in a run of
// the shipped build on a channel, whose site took it for a robot.
else if (url.includes('/playlist') && !args.includes('--flat-playlist'))
  fail(`[site] 1: Sign in to confirm you’re not a bot. ${COOKIES}`);
else if (url.includes('/playlist'))
  process.stdout.write(
    JSON.stringify({
      _type: 'playlist',
      title: 'Many',
      entries: [{ title: 'One' }, { title: 'Two' }],
    }),
  );
else if (url.includes('/long-title')) {
  // A title as a site may write it: markup, lines, a control character, far too long.
  process.stdout.write(
    JSON.stringify({ ...video, title: `<b>Long</b>\r\n\u0007${'trip '.repeat(2000)}` }),
  );
} else if (url.includes('/far-title')) {
  // A title of letters past ASCII and an emoji: É, the two of Tokyo, a clapper board.
  process.stdout.write(
    JSON.stringify({
      ...video,
      title: String.fromCodePoint(0xc9, 0x20, 0x6771, 0x4eac, 0x20, 0x1f3ac),
    }),
  );
} else if (url.includes('/no-title')) {
  const { title: _none, ...untitled } = video;
  process.stdout.write(JSON.stringify(untitled));
} else if (url.includes('/title-flood')) {
  // One line that never ends.
  process.stdout.write('"'.concat('x'.repeat(100_000)));
  hang();
} else if (url.includes('/says-nothing')) process.exit(0);
// A title that is no text: yt-dlp prints it as JSON all the same.
else if (url.includes('/number-title'))
  process.stdout.write(JSON.stringify({ ...video, title: 1080 }));
else if (url.includes('/unknown')) fail(`No suitable extractor found for URL ${url}`);
else if (url.includes('/unsupported')) fail(`Unsupported URL: ${url}`);
// The words of the shipped build on an archive.org book and collection.
else if (url.includes('/book')) fail('opening play-av tag not found');
// Shown to those signed in alone: with a session, whatever `?then=` names.
else if (url.includes('/account-only')) {
  const then = url.split('then=')[1];
  if (session === undefined || then === 'refused') fail(`[Example] v1: Log in first. ${COOKIES}`);
  else if (then === 'quoted') process.stdout.write(session.text);
  else if (then === 'hang') hang();
  else process.stdout.write(JSON.stringify(video));
} else if (url.includes('/no-formats')) fail('[Example] v1: No video formats found!');
else if (url.includes('/drm')) fail('[Example] v1: This video is DRM protected');
else if (url.includes('/private'))
  fail('[Example] v1: Private video. Sign in if you have been granted access');
else if (url.includes('/removed'))
  fail('[Example] v1: Video unavailable. This video has been removed');
else if (url.includes('/geo'))
  fail('[Example] v1: The uploader has not made this video available in your country');
// Where a site shows the page only to a signed-in person, or to those it lets in (#208): the
// readers' own sentences, then the hint `raise_login_required` ends them with. Each says where its
// words come from: seen in a run of the shipped build 2026.11.23 on 2 December 2026, or read from
// that version's source, where no page that gives them was at hand.
// Seen in a run, on a public video of yt-dlp's own tests.
else if (url.includes('/tiktok-login'))
  fail(
    `[TikTok] 7047596209028074758: TikTok is requiring login for access to this content. ${COOKIES}`,
  );
// From the source (`extractor/tiktok.py`, statuses 10216 and 10222: a private post or account).
else if (url.includes('/tiktok-private'))
  fail(
    `[TikTok] 7047596209028074758: You do not have permission to view this post. Log into an account that has access. ${COOKIES}`,
  );
// From the source (`extractor/tiktok.py`, `isContentClassified`).
else if (url.includes('/tiktok-classified'))
  fail(
    `[TikTok] 7047596209028074758: This post may not be comfortable for some audiences. Log in for access. ${COOKIES}`,
  );
// Seen in a run, on a reel Instagram shows only to signed-in adults; its id made up.
else if (url.includes('/instagram-empty'))
  fail(
    `[Instagram] DxAmpleId01: Instagram sent an empty media response. Check if this post is accessible in your browser without being logged-in. If it is not, then use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Otherwise, if the post is accessible in browser without being logged-in, please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U`,
  );
// From the source (`extractor/instagram.py`: a private account's post).
else if (url.includes('/instagram-followers'))
  fail(
    `[Instagram] DxAmpleId01: This content is only available for registered users who follow this account. ${COOKIES}`,
  );
// From the source (`extractor/instagram.py`, "Restricted Video"): the words after the colon are
// Instagram's own title and description, which yt-dlp passes on, and were not seen.
else if (url.includes('/instagram-restricted'))
  fail(
    `[Instagram] DxAmpleId01: Restricted Video: You must be 18 years old or over to see this video. ${COOKIES}`,
  );
// Seen in a run, on a video Instagram plays to the owner, signed in; its id made up. No hint of a
// sign-in follows.
else if (url.includes('/instagram-audience'))
  fail(
    "[Instagram] DxAmpleId01: This content isn't available to everyone: It can't be seen by certain audiences.",
  );
// From the source (`extractor/instagram.py`, a redirect to the login page).
else if (url.includes('/instagram-rate'))
  fail(
    `[Instagram] DxAmpleId01: The webpage request was redirected to the login page. You have exceeded the rate-limit for accessing posts anonymously. ${COOKIES}`,
  );
// Seen in a run, on an age-restricted video of yt-dlp's own tests.
else if (url.includes('/youtube-age'))
  fail(
    `[youtube] v1: Sign in to confirm your age. This video may be inappropriate for some users. ${COOKIES}. ${YOUTUBE_COOKIES}`,
  );
// YouTube's words to CI's runners (#399), ended as the source ends YouTube's reasons
// (`extractor/youtube/_video.py`, with `_youtube_login_hint` of `extractor/youtube/_base.py`).
else if (url.includes('/youtube-bot'))
  fail(`[youtube] v1: Sign in to confirm you're not a bot. ${COOKIES}. ${YOUTUBE_COOKIES}`);
// From the source of 2026.12.12 (`extractor/youtube/_video.py`): what follows YouTube's own reason,
// which was not seen, when it asks for a captcha.
else if (url.includes('/youtube-captcha'))
  fail('[youtube] v1: Video unavailable. YouTube is requiring a captcha challenge before playback');
// From the source of 2026.12.12 (`extractor/peekvids.py`).
else if (url.includes('/peekvids-bot'))
  fail(
    `[PeekVids] v1: You are suspected as a bot. Wait, or pass the captcha on the site and provide cookies. ${COOKIES}`,
  );
// A video removed, whose address names a captcha: the id stands in the line too.
else if (url.includes('/about-recaptcha-gone'))
  fail('[TedTalk] how-the-captcha-works: This video has been removed.');
// YouTube's words of a video for a channel's members, with no hint of a sign-in: from yt-dlp's
// reports 13710 and 18205 (#631).
else if (url.includes('/youtube-members'))
  fail(
    '[youtube] v1: Join this channel to get access to members-only content like this video, and other exclusive perks.',
  );
// From the source of 2026.10.26 (`extractor/bilibili.py`); between the colon and the hint stand
// the site's own words, which were not seen.
else if (url.includes('/bilibili-supporters'))
  fail(`[BiliBili] v1: This is a supporter-only video: A level. ${COOKIES}`);
// From the source of 2026.10.26 (`extractor/laracasts.py`, `extractor/thisoldhouse.py`).
else if (url.includes('/subscribers'))
  fail(`[Laracasts] v1: This video is only available for subscribers. ${COOKIES}`);
// From the source of 2026.10.26 (`extractor/adn.py`, `extractor/boosty.py`).
else if (url.includes('/subscription'))
  fail(`[Boosty] v1: This post requires a subscription. ${COOKIES}`);
// YouTube's words of a private video (`/private` above), ended as the source ends its reasons
// (`extractor/youtube/_video.py`, with `_youtube_login_hint` of `extractor/youtube/_base.py`).
else if (url.includes('/youtube-private'))
  fail(
    `[youtube] v1: Private video. Sign in if you have been granted access to this video. ${COOKIES}. ${YOUTUBE_COOKIES}`,
  );
// From the source (`extractor/common.py`): a reader that takes a password ends its default
// sentence with another hint.
else if (url.includes('/password-site'))
  fail(
    '[Example] v1: This video is only available for registered users. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (example) to provide account credentials. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies',
  );
else if (url.includes('/busy'))
  fail(
    '[Example] v1: Unable to download webpage: HTTP Error 503: Service Unavailable (caused by <HTTPError 503: Service Unavailable>)',
  );
else if (url.includes('/too-many'))
  fail('[Example] v1: Unable to download webpage: HTTP Error 429: Too Many Requests');
// From a real run, 30 December 2026, yt-dlp 2026.10.26.
else if (url.includes('/blocked'))
  fail(
    '[BilibiliSpaceVideo] 3985676: Request is blocked by server (412), please wait and try later.',
  );
else if (url.includes('/warned')) {
  // A warning that names a cause, before an error that names another.
  process.stderr.write('WARNING: [Example] v1: some formats are DRM protected and not available\n');
  fail('[Example] v1: something no rule knows');
} else if (url.includes('/crash')) {
  // Not yt-dlp's own words: its build stopped before it ran.
  process.stderr.write('[PYI-1:ERROR] Could not create temporary directory!\n');
  process.exit(1);
} else if (url.includes('/garbage')) process.stdout.write('not json at all');
else if (url.includes('/flood')) {
  process.stdout.write('x'.repeat(5000));
  hang();
} else if (url.includes('/silent-first-run')) {
  // As a build may run on a person's Windows the first time (#399): its first run says nothing in
  // the time it is given, and the next answers.
  const ran = `${given}.ran`;
  if (existsSync(ran)) process.stdout.write(JSON.stringify(video));
  else {
    writeWhole(ran, '');
    hang();
  }
} else if (url.includes('/slow')) hang();
else if (
  url.includes('/two-processes') ||
  url.includes('/orphaned-holder') ||
  url.includes('/first-gone')
) {
  // As yt-dlp's builds run: a second process, which holds the output, does the reading (#170).
  // For `/orphaned-holder` it is started by a process that ends at once, and on Windows no tree of
  // the first process reaches it then. On Windows Node puts the children it starts in a job that
  // ends them when it ends; yt-dlp's build does not, and `detached` keeps them out of it. Elsewhere
  // they stay in the first process's group, as a forked child does.
  const holder = 'setTimeout(() => undefined, 20_000)';
  const apart = process.platform === 'win32';
  const code = url.includes('/orphaned-holder')
    ? `const { spawn } = require('node:child_process');
       const held = spawn(process.execPath, ['-e', ${JSON.stringify(holder)}], { stdio: ['ignore', 'inherit', 'inherit'], detached: ${String(apart)} });
       held.unref();
       const { existsSync, renameSync, rmSync, writeFileSync } = require('node:fs');
       const writeWhole = ${String(writeWhole)};
       writeWhole(process.argv[1], String(held.pid));`
    : holder;
  const holderPidFile = `${given}.holder`;
  const second = spawn(process.execPath, ['-e', code, holderPidFile], {
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: apart,
  });
  if (!url.includes('/orphaned-holder')) writeWhole(holderPidFile, String(second.pid));
  // `/first-gone`: the first process ends by itself and leaves the second reading.
  if (url.includes('/first-gone')) second.unref();
  else hang();
} else if (url.includes('/holds-its-folder')) {
  // What yt-dlp's second process may do when no tree reaches it (#174): outlive the stop, and
  // keep the folder it unpacked into from being removed. On Windows a process working in a folder
  // does, started by one that ends at once so that taskkill's tree misses it; elsewhere nothing a
  // process does stops a removal, and a folder that cannot be written stands in for it. What it
  // writes beside its file says how to let go: the holder to end, or the folder to give back.
  // `first-to-go` is removed by the first removal tried: a spec sees that it has been tried. What
  // is held is two levels down, where yt-dlp's build keeps its runtime (`_MEI…/python3xx.dll`).
  const unpacked = join(process.env.TEMP ?? '', '_MEI1', 'lib');
  mkdirSync(unpacked, { recursive: true });
  writeFileSync(join(unpacked, 'python3.dll'), 'unpacked');
  writeFileSync(join(process.env.TEMP ?? '', 'first-to-go'), '');
  const held = `${given}.held`;
  if (process.platform === 'win32') {
    // Written by the holder once it runs, in its folder: then the folder is held.
    const holder = `const { existsSync, renameSync, rmSync, writeFileSync } = require('node:fs');
      const writeWhole = ${String(writeWhole)};
      writeWhole(${JSON.stringify(held)}, JSON.stringify({ pid: process.pid }));
      setTimeout(() => undefined, 30_000);`;
    const code = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(holder)}], { cwd: ${JSON.stringify(unpacked)}, detached: true, stdio: 'ignore' }).unref();`;
    spawn(process.execPath, ['-e', code], { stdio: 'ignore', detached: true });
  } else {
    chmodSync(unpacked, 0o555);
    writeWhole(held, JSON.stringify({ folder: unpacked }));
  }
  // `?answers`: it reads the page, and its folder stays held once it has ended by itself.
  if (url.includes('?answers')) process.stdout.write(JSON.stringify(video));
  else hang();
} else fail('[Example] v1: something no rule knows');
