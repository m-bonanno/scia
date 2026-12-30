import { PageFailure } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { chooseMedia, type PageFormat, PageError } from './media-choice.ts';

const file = (overrides: Partial<PageFormat> = {}): PageFormat => ({
  url: 'https://cdn.example/video.mp4',
  protocol: 'https',
  ext: 'mp4',
  vcodec: 'avc1',
  acodec: 'mp4a',
  height: 720,
  hasDrm: false,
  headers: {},
  bitrate: null,
  languagePreference: null,
  requestBytes: null,
  ...overrides,
});

// A picture with no sound, and a sound with no picture, as a site offers them apart.
const picture = (overrides: Partial<PageFormat> = {}) =>
  file({
    url: 'https://cdn.example/picture.mp4',
    vcodec: 'avc1.640028',
    acodec: 'none',
    ...overrides,
  });
const sound = (overrides: Partial<PageFormat> = {}) =>
  file({
    url: 'https://cdn.example/sound.m4a',
    ext: 'm4a',
    vcodec: 'none',
    acodec: 'mp4a.40.2',
    height: null,
    bitrate: 128,
    ...overrides,
  });

const cookie = (name: string) => [
  {
    name,
    value: 'spec-0000',
    domain: 'cdn.example',
    path: '/',
    secure: true,
    hostOnly: true,
    expires: null,
  },
];

// An image of a post (#451): the one format a post that is a picture gives.
const image = (overrides: Partial<PageFormat> = {}) =>
  file({
    url: 'https://cdn.example/photo_n.jpg',
    ext: 'jpg',
    vcodec: undefined,
    acodec: undefined,
    height: null,
    ...overrides,
  });

describe('chooseMedia', () => {
  it('takes the image of a page that offers nothing else, as one file with no lines named (#451)', () => {
    expect(chooseMedia([image()])).toEqual({
      url: 'https://cdn.example/photo_n.jpg',
      headers: {},
      requestBytes: null,
      kind: 'file',
      info: { ext: 'jpg', height: null },
    });
  });

  it('never takes an image beside a video, and keeps an image only in the container its name carries', () => {
    expect(chooseMedia([image(), file()]).info.ext).toBe('mp4');
    expect(chooseMedia([image()], 'jpg').info.ext).toBe('jpg');
    expect(() => chooseMedia([image()], 'mp4')).toThrow(PageError);
    expect(() => chooseMedia([image({ hasDrm: true })])).toThrow(PageError);
    // Never beside a video Scia cannot fetch either.
    expect(() => chooseMedia([image(), file({ protocol: 'http_dash_segments' })])).toThrow(
      PageError,
    );
    // Only a page of images alone: an image beside a sound is no post's picture.
    expect(() => chooseMedia([image(), sound()])).toThrow(PageError);
  });

  it('takes the format with the most lines of picture, among those that are one file with sound', () => {
    const chosen = chooseMedia([
      file({ url: 'https://cdn.example/360.mp4', height: 360 }),
      file({ url: 'https://cdn.example/1080.mp4', height: 1080 }),
      file({ url: 'https://cdn.example/720.mp4', height: 720 }),
    ]);

    expect(chosen.url).toBe('https://cdn.example/1080.mp4');
    expect(chosen.info).toEqual({ ext: 'mp4', height: 1080 });
  });

  it('leaves aside a picture with no sound to go with it, a sound alone, and DASH', () => {
    const chosen = chooseMedia([
      picture({ url: 'https://cdn.example/video-only.mp4', height: 2160 }),
      sound({ url: 'https://cdn.example/opus.webm', ext: 'webm', acodec: 'opus' }),
      file({ url: 'https://cdn.example/dash', height: 1080, protocol: 'http_dash_segments' }),
      file({ url: 'https://cdn.example/480.mp4', height: 480 }),
    ]);

    expect(chosen.url).toBe('https://cdn.example/480.mp4');
  });

  it('takes a format whose codecs the site does not name as one with picture and sound', () => {
    const chosen = chooseMedia([file({ vcodec: undefined, acodec: undefined, height: 240 })]);

    expect(chosen.info).toEqual({ ext: 'mp4', height: 240 });
  });

  it('takes an mp4, which every player opens, over another container, but a webm of more lines (the owner, #239)', () => {
    const chosenOf = (...formats: PageFormat[]) => chooseMedia(formats).url;
    const mp4 = file({ url: 'https://cdn.example/b.mp4', ext: 'mp4', height: 480 });
    const webm = (height: number | null) =>
      file({ url: 'https://cdn.example/a.webm', ext: 'webm', height });
    const ogv = file({ url: 'https://cdn.example/c.ogv', ext: 'ogv', height: 720 });

    expect(chosenOf(mp4, ogv, webm(480))).toBe(mp4.url);
    expect(chosenOf(mp4, ogv, webm(481))).toBe('https://cdn.example/a.webm');
    // Lines not named are not more lines.
    expect(chosenOf(mp4, webm(null))).toBe(mp4.url);
    expect(chosenOf(file({ url: mp4.url, height: null }), webm(1080))).toBe(mp4.url);
    // With no mp4 at all, the most lines of picture in whatever container.
    expect(chosenOf(webm(480), ogv)).toBe(ogv.url);
  });

  it('joins a picture and a sound offered apart in webm only for more lines than any mp4 (the owner, #239)', () => {
    const vp9 = (height: number) =>
      picture({
        url: `https://cdn.example/${String(height)}.webm`,
        ext: 'webm',
        vcodec: 'vp9',
        height,
      });
    const opus = sound({ url: 'https://cdn.example/opus.webm', ext: 'webm', acodec: 'opus' });
    const chosenOf = (...formats: PageFormat[]) => {
      const { url, info, sound: with_ } = chooseMedia(formats);
      return [url, info.ext, with_?.url];
    };
    const mp4 = [picture({ height: 1080 }), sound()];

    expect(chosenOf(...mp4, vp9(1080), opus)).toEqual([mp4[0]?.url, 'mp4', mp4[1]?.url]);
    expect(chosenOf(...mp4, vp9(1080), vp9(2160), opus)).toEqual([vp9(2160).url, 'webm', opus.url]);
    // Each with a sound of its own container, or not at all.
    expect(chosenOf(...mp4, vp9(2160))).toEqual([mp4[0]?.url, 'mp4', mp4[1]?.url]);
    // A download that holds bytes of an mp4 goes on as one.
    expect(chooseMedia([...mp4, vp9(2160), opus], 'mp4').info.ext).toBe('mp4');
    expect(chooseMedia([...mp4, vp9(2160), opus], 'webm').info.ext).toBe('webm');
    // A join refused in one container leaves the other's.
    expect(chooseMedia([...mp4, vp9(2160), opus], undefined, { joins: ['mp4'] }).info.ext).toBe(
      'mp4',
    );
  });

  it("takes VP9's first profile, which every screen shows as it is, at as many lines (#239)", () => {
    const inWebm = (url: string, vcodec: string, height = 2160) =>
      picture({ url: `https://cdn.example/${url}`, ext: 'webm', vcodec, height });
    const opus = sound({ ext: 'webm', acodec: 'opus' });

    for (const plain of ['vp9', 'vp9.0', 'vp09.00.50.08']) {
      const chosen = chooseMedia([
        inWebm('plain', plain),
        inWebm('hdr', 'vp9.2'),
        inWebm('hdr-named', 'vp09.02.50.10'),
        inWebm('av1', 'av01.0.12M.08'),
        opus,
      ]);
      expect(chosen.url).toBe('https://cdn.example/plain');
    }
    expect(chooseMedia([inWebm('plain', 'vp9'), inWebm('more', 'vp9.2', 4320), opus]).url).toBe(
      'https://cdn.example/more',
    );
  });

  it('takes the later one the site lists between equals', () => {
    expect(
      chooseMedia([
        file({ url: 'https://cdn.example/first.mp4' }),
        file({ url: 'https://cdn.example/second.mp4' }),
      ]).url,
    ).toBe('https://cdn.example/second.mp4');
  });

  it('takes the best picture of a video its site says is silent, and of no other (#875)', () => {
    const pictures = [
      file({ url: 'https://cdn.example/unnamed.mp4', acodec: 'none', height: null }),
      picture({ url: 'https://cdn.example/640.mp4', height: 640 }),
      picture({ url: 'https://cdn.example/360.mp4', height: 360 }),
    ];

    const silent = pictures.map((format) => ({ ...format, isSilent: true }));
    expect(chooseMedia(silent)).toMatchObject({
      url: 'https://cdn.example/640.mp4',
      kind: 'file',
      info: { ext: 'mp4', height: 640 },
    });
    expect(() => chooseMedia(pictures)).toThrow(
      expect.objectContaining({ failure: PageFailure.FormatUnsupported }),
    );
  });

  it('takes an HLS stream, which it makes into an mp4, when it has more lines than any file', () => {
    const chosen = chooseMedia([
      file({ url: 'https://cdn.example/480.mp4', height: 480 }),
      file({
        url: 'https://cdn.example/1080/index.m3u8',
        protocol: 'm3u8_native',
        height: 1080,
        streamQueries: { pieces: 'Signature=s', key: 'Signature=k' },
        videoSeconds: 895,
        formatId: 'hls-1080',
      }),
      file({ url: 'https://cdn.example/dash', protocol: 'http_dash_segments', height: 2160 }),
    ]);

    expect(chosen).toEqual({
      url: 'https://cdn.example/1080/index.m3u8',
      headers: {},
      requestBytes: null,
      streamQueries: { pieces: 'Signature=s', key: 'Signature=k' },
      videoSeconds: 895,
      formatId: 'hls-1080',
      kind: 'hls',
      info: { ext: 'mp4', height: 1080 },
    });
  });

  it('takes a file over a stream of as many lines: it is fetched as it stands', () => {
    const chosen = chooseMedia([
      file({ url: 'https://cdn.example/720.mp4' }),
      file({ url: 'https://cdn.example/720/index.m3u8', protocol: 'm3u8' }),
    ]);

    expect([chosen.url, chosen.kind]).toEqual(['https://cdn.example/720.mp4', 'file']);
  });

  it('puts a format of unknown height below every known one', () => {
    expect(
      chooseMedia([
        file({ url: 'https://cdn.example/unknown.mp4', height: null }),
        file({ url: 'https://cdn.example/144.mp4', height: 144 }),
      ]).url,
    ).toBe('https://cdn.example/144.mp4');
  });

  it('keeps the headers the site asks for with the format it chose', () => {
    const chosen = chooseMedia([
      file({ headers: { 'User-Agent': 'Agent/1', Referer: 'https://site.example/' } }),
    ]);

    expect(chosen.headers).toEqual({ 'User-Agent': 'Agent/1', Referer: 'https://site.example/' });
  });

  it('keeps the request size its reader names with the file, the picture and the sound it chose, each its own, and none with a stream (#421)', () => {
    const MIB = 1024 * 1024;
    expect(chooseMedia([file({ requestBytes: 10 * MIB })]).requestBytes).toBe(10 * MIB);

    const pair = chooseMedia([
      file({ height: 360, requestBytes: MIB }),
      picture({ height: 1080, requestBytes: 10 * MIB }),
      sound({ requestBytes: 2 * MIB }),
    ]);
    expect(pair.kind).toBe('pair');
    expect(pair.requestBytes).toBe(10 * MIB);
    expect(pair.sound?.requestBytes).toBe(2 * MIB);

    const stream = chooseMedia([
      file({
        url: 'https://cdn.example/1080/index.m3u8',
        protocol: 'm3u8_native',
        height: 1080,
        requestBytes: 10 * MIB,
      }),
    ]);
    expect(stream.kind).toBe('hls');
    expect(stream.requestBytes).toBeNull();
  });

  it('never takes a protected format, and says so when only protected ones are left', () => {
    expect(
      chooseMedia([
        file({ url: 'https://cdn.example/protected.mp4', height: 1080, hasDrm: true }),
        file({ url: 'https://cdn.example/open.mp4', height: 360 }),
      ]).url,
    ).toBe('https://cdn.example/open.mp4');

    expect(() => chooseMedia([file({ hasDrm: true })])).toThrow(
      expect.objectContaining({ failure: PageFailure.Drm }),
    );
  });

  it('says a video offered only as DASH, or apart in forms it does not join, is not one it can fetch yet, and not that the page is unreadable', () => {
    const streams = () =>
      chooseMedia([
        file({ protocol: 'http_dash_segments' }),
        file({ protocol: 'https', acodec: 'none' }),
      ]);
    const apart = () =>
      chooseMedia([
        picture({ ext: 'webm', vcodec: 'vp09.00.40.08', height: 2160 }),
        sound({ acodec: 'mp4a.40.2' }),
      ]);

    expect(streams).toThrow(PageError);
    expect(streams).toThrow(expect.objectContaining({ failure: PageFailure.FormatUnsupported }));
    expect(apart).toThrow(expect.objectContaining({ failure: PageFailure.FormatUnsupported }));
  });

  it('joins a picture and a sound offered apart when the picture has more lines than any one file', () => {
    const chosen = chooseMedia([
      file({ url: 'https://cdn.example/360.mp4', height: 360 }),
      picture({
        url: 'https://cdn.example/1080.mp4',
        height: 1080,
        headers: { Referer: 'https://site.example/' },
      }),
      picture({ url: 'https://cdn.example/720.mp4', height: 720 }),
      sound({ url: 'https://cdn.example/48k.m4a', bitrate: 48 }),
      sound({
        url: 'https://cdn.example/128k.m4a',
        bitrate: 128,
        headers: { 'User-Agent': 'Agent/1' },
      }),
    ]);

    expect(chosen).toEqual({
      url: 'https://cdn.example/1080.mp4',
      headers: { Referer: 'https://site.example/' },
      requestBytes: null,
      kind: 'pair',
      info: { ext: 'mp4', height: 1080 },
      sound: {
        url: 'https://cdn.example/128k.m4a',
        headers: { 'User-Agent': 'Agent/1' },
        requestBytes: null,
      },
    });
  });

  it('takes one file over a picture and sound of as many lines: nothing to join', () => {
    const chosen = chooseMedia([
      picture({ height: 720 }),
      sound(),
      file({ url: 'https://cdn.example/720.mp4', height: 720 }),
    ]);

    expect([chosen.url, chosen.kind]).toEqual(['https://cdn.example/720.mp4', 'file']);
  });

  it('takes a picture and sound over a stream of as many lines: two files over several connections', () => {
    const chosen = chooseMedia([
      file({
        url: 'https://cdn.example/1080/index.m3u8',
        protocol: 'm3u8_native',
        height: 1080,
        streamQueries: { pieces: 'Signature=s', key: 'Signature=k' },
      }),
      picture({ height: 1080 }),
      sound(),
    ]);

    expect(chosen.kind).toBe('pair');
  });

  it('takes H.264, which every player opens, over AV1 of as many lines, and AV1 when it has more (the owner, #99)', () => {
    const h264 = picture({
      url: 'https://cdn.example/h264.mp4',
      height: 1080,
      vcodec: 'avc1.640028',
    });
    const av1 = (height: number) =>
      picture({
        url: 'https://cdn.example/av1-' + String(height) + '.mp4',
        height,
        vcodec: 'av01.0.08M.08',
      });

    expect(chooseMedia([h264, av1(1080), sound()]).url).toBe('https://cdn.example/h264.mp4');
    expect(chooseMedia([av1(1080), h264, sound()]).url).toBe('https://cdn.example/h264.mp4');
    expect(chooseMedia([h264, av1(2160), sound()]).url).toBe('https://cdn.example/av1-2160.mp4');
  });

  it('never joins HEVC, VP9, a picture outside an mp4, or a sound that is not AAC (the owner, #99)', () => {
    const chosen = chooseMedia([
      picture({ url: 'https://cdn.example/hevc.mp4', height: 2160, vcodec: 'hvc1.2.4.L153' }),
      picture({ url: 'https://cdn.example/hev1.mp4', height: 2160, vcodec: 'hev1.1.6.L150' }),
      picture({ url: 'https://cdn.example/vp9.mp4', height: 2160, vcodec: 'vp09.00.50.08' }),
      picture({
        url: 'https://cdn.example/av1.webm',
        ext: 'webm',
        height: 2160,
        vcodec: 'av01.0.12M.08',
      }),
      picture({ url: 'https://cdn.example/480.mp4', height: 480 }),
      sound({ url: 'https://cdn.example/opus.m4a', acodec: 'opus', bitrate: 160 }),
      sound({ url: 'https://cdn.example/aac.m4a', bitrate: 96 }),
    ]);

    expect([chosen.url, chosen.sound?.url]).toEqual([
      'https://cdn.example/480.mp4',
      'https://cdn.example/aac.m4a',
    ]);
  });

  it("takes a sound a site names 'aac', as niconico does (#882)", () => {
    expect(chooseMedia([picture(), sound({ acodec: 'aac' })]).sound?.url).toBe(
      'https://cdn.example/sound.m4a',
    );
  });

  it("keeps each format's own cookies (#882)", () => {
    const [ofPicture, ofSound] = [cookie('picture'), cookie('sound')];
    const pair = chooseMedia([picture({ cookies: ofPicture }), sound({ cookies: ofSound })]);

    expect(pair).toMatchObject({ kind: 'pair', cookies: ofPicture, sound: { cookies: ofSound } });
    expect(chooseMedia([file({ cookies: ofPicture }), file({ height: 360 })]).cookies).toEqual(
      ofPicture,
    );
    expect(chooseMedia([picture({ cookies: ofPicture }), sound()]).sound).not.toHaveProperty(
      'cookies',
    );
  });

  it("takes the video's own language first, then the sound of the highest bitrate", () => {
    const chosen = chooseMedia([
      picture(),
      sound({ url: 'https://cdn.example/dubbed.m4a', bitrate: 256, languagePreference: -1 }),
      sound({ url: 'https://cdn.example/original.m4a', bitrate: 128, languagePreference: 10 }),
      sound({ url: 'https://cdn.example/original-low.m4a', bitrate: 48, languagePreference: 10 }),
    ]);

    expect(chosen.sound?.url).toBe('https://cdn.example/original.m4a');
  });

  it('joins nothing protected, and nothing outside one file over http(s)', () => {
    const chosen = chooseMedia([
      picture({ url: 'https://cdn.example/protected.mp4', height: 2160, hasDrm: true }),
      picture({
        url: 'https://cdn.example/dash.mp4',
        height: 1440,
        protocol: 'http_dash_segments',
      }),
      picture({ url: 'https://cdn.example/1080.mp4', height: 1080 }),
      sound({ url: 'https://cdn.example/protected.m4a', hasDrm: true, bitrate: 256 }),
      sound({ url: 'https://cdn.example/open.m4a', bitrate: 64 }),
    ]);

    expect([chosen.url, chosen.sound?.url]).toEqual([
      'https://cdn.example/1080.mp4',
      'https://cdn.example/open.m4a',
    ]);
  });

  it('takes the best one file or stream, and no pair, once a join was refused (#241)', () => {
    const formats = [
      file({ url: 'https://cdn.example/360.mp4', height: 360 }),
      file({ url: 'https://cdn.example/720/index.m3u8', protocol: 'm3u8_native', height: 720 }),
      picture({ height: 1080 }),
      sound(),
    ];

    expect(chooseMedia(formats).kind).toBe('pair');
    const chosen = chooseMedia(formats, undefined, { joins: [] });
    expect([chosen.url, chosen.kind]).toEqual(['https://cdn.example/720/index.m3u8', 'hls']);
    expect(chooseMedia(formats, 'mp4', { joins: [] }).kind).toBe('hls');
  });

  describe('a stream whose sound is in a playlist of its own (#877)', () => {
    const PLAYLIST = { protocol: 'm3u8_native', ext: 'mp4' } as const;
    const streamPicture = (height: number, overrides: Partial<PageFormat> = {}) =>
      picture({
        ...PLAYLIST,
        url: `https://cdn.example/${String(height)}.m3u8`,
        height,
        videoSeconds: 60,
        ...overrides,
      });
    const streamSound = (name: string, overrides: Partial<PageFormat> = {}) =>
      sound({
        ...PLAYLIST,
        url: `https://cdn.example/${name}.m3u8`,
        acodec: undefined,
        bitrate: null,
        ...overrides,
      });

    it('takes both, each asked as its site signs it', () => {
      const queries = { pieces: 'Signature=s', key: '' };
      const chosen = chooseMedia([
        streamSound('sound', { streamQueries: queries }),
        streamPicture(1080, { formatId: 'hls-1080' }),
      ]);

      expect(chosen).toMatchObject({
        kind: 'hls',
        formatId: 'hls-1080',
        url: 'https://cdn.example/1080.m3u8',
        info: { ext: 'mp4', height: 1080 },
        videoSeconds: 60,
        streamQueries: null,
        sound: { url: 'https://cdn.example/sound.m3u8', streamQueries: queries },
      });
    });

    it("takes a sound named 'aac', each with its own cookies (#882)", () => {
      const [ofPicture, ofSound] = [cookie('picture'), cookie('sound')];
      const chosen = chooseMedia([
        streamSound('sound', { acodec: 'aac', cookies: ofSound }),
        streamPicture(1080, { cookies: ofPicture }),
      ]);

      expect(chosen).toMatchObject({
        kind: 'hls',
        cookies: ofPicture,
        sound: { url: 'https://cdn.example/sound.m3u8', cookies: ofSound },
      });
    });

    it('is the last way at as many lines, and wins with more', () => {
      const apart = [streamSound('sound'), streamPicture(720)];
      const whole = file({ url: 'https://cdn.example/whole.m3u8', ...PLAYLIST, height: 720 });

      expect(chooseMedia([whole, ...apart]).sound).toBeUndefined();
      expect(chooseMedia([...apart, picture({ height: 720 }), sound()]).kind).toBe('pair');
      expect(chooseMedia([whole, streamSound('sound'), streamPicture(1080)]).sound).toBeDefined();
    });

    it('takes the last sound listed, of the manifest that names the picture', () => {
      const chosen = chooseMedia([
        streamSound('low', { manifest: 'a' }),
        streamSound('high', { manifest: 'a' }),
        streamSound('elsewhere', { manifest: 'b' }),
        streamPicture(720, { manifest: 'a' }),
      ]);

      expect(chosen.sound?.url).toBe('https://cdn.example/high.m3u8');
    });

    it('is of H.264 or AV1 and of AAC where they say, never protected, and refused by itself', () => {
      const pageOf = (...formats: PageFormat[]) => [
        file({ url: 'https://cdn.example/360.mp4', height: 360 }),
        ...formats,
      ];
      for (const formats of [
        pageOf(streamSound('sound'), streamPicture(1080, { vcodec: 'hvc1.2.4.L123' })),
        pageOf(streamSound('sound', { acodec: 'ec-3' }), streamPicture(1080)),
        pageOf(streamSound('sound', { hasDrm: true }), streamPicture(1080)),
        pageOf(sound(), streamPicture(1080)),
      ]) {
        expect(chooseMedia(formats).url).toBe('https://cdn.example/360.mp4');
      }
      const both = pageOf(
        streamSound('sound'),
        streamPicture(1080),
        picture({ height: 720 }),
        sound(),
      );
      expect(chooseMedia(both, undefined, { joins: ['mp4', 'webm'] }).kind).toBe('pair');
      expect(chooseMedia(both, undefined, { joins: ['webm', 'stream'] }).kind).toBe('hls');
    });
  });

  it('says a page that offers nothing but a pair refused is in a form it cannot download (#241)', () => {
    expect(() => chooseMedia([picture({ height: 1080 }), sound()], 'mp4', { joins: [] })).toThrow(
      expect.objectContaining({ failure: PageFailure.FormatUnsupported }),
    );
  });

  it('joins nothing for a download whose bytes are of another container than an mp4', () => {
    const chosen = chooseMedia(
      [
        picture({ height: 1080 }),
        sound(),
        file({ url: 'https://cdn.example/a.webm', ext: 'webm', height: 360 }),
      ],
      'webm',
    );

    expect([chosen.url, chosen.kind]).toEqual(['https://cdn.example/a.webm', 'file']);
  });

  it('says a video is protected when every format with a picture is, whatever its sound alone is', () => {
    expect(() =>
      chooseMedia([
        file({ hasDrm: true }),
        picture({ hasDrm: true, height: 1080 }),
        sound({ hasDrm: false }),
      ]),
    ).toThrow(expect.objectContaining({ failure: PageFailure.Drm }));
  });

  it('never says a video whose formats are sound alone is protected', () => {
    expect(() => chooseMedia([sound({ hasDrm: false })])).toThrow(
      expect.objectContaining({ failure: PageFailure.FormatUnsupported }),
    );
  });

  it('says a page with no format at all could not be read', () => {
    expect(() => chooseMedia([])).toThrow(
      expect.objectContaining({ failure: PageFailure.Unreadable }),
    );
  });
});
