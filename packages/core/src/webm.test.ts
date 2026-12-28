import { describe, expect, it } from 'vitest';
import { WebmError, type WebmFrame, WebmReader, WebmRefusal, WebmWriter } from './webm.ts';

const element = (id: string, ...parts: readonly (string | number[])[]): number[] => {
  const data = parts.flatMap((part) => (typeof part === 'string' ? hex(part) : part));
  // A size on two bytes.
  return [...hex(id), 0x40 | (data.length >> 8), data.length & 0xff, ...data];
};
const hex = (text: string) => (text.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
const letters = (text: string) => Array.from(text, (letter) => letter.charCodeAt(0));

const EBML = element('1a45dfa3', element('4282', letters('webm')));
const SEGMENT = hex('1853806701ffffffffffffff');
const info = (scale = '0f4240') =>
  element('1549a966', element('2ad7b1', scale), element('4489', hex('447a0000')));
const track = (type: number, codec: string, ...more: number[][]) =>
  element(
    'ae',
    element('d7', [7]),
    element('73c5', [9]),
    element('83', [type]),
    element('86', letters(codec)),
    ...more,
  );
const tracks = (...entries: number[][]) => element('1654ae6b', ...entries);
// Track 7, `at` after its cluster's time, its flags, then what it holds.
const block = (at: number, flags: number, data: number) => [
  0x87,
  (at >> 8) & 0xff,
  at & 0xff,
  flags,
  data,
];
const cluster = (atMs: number, ...inside: number[][]) =>
  element('1f43b675', element('e7', [atMs >> 8, atMs & 0xff]), ...inside);
const KEY = 0x80;

const PICTURE = [...EBML, ...SEGMENT, ...info(), ...tracks(track(1, 'V_VP9'))];
const SOUND = [...EBML, ...SEGMENT, ...info(), ...tracks(track(2, 'A_OPUS'))];

const read = (reader: WebmReader, bytes: number[]) => reader.push(Uint8Array.from(bytes));
const seen = (frames: WebmFrame[]) =>
  frames.map(({ atMs, key, bytes }) => [atMs, key, bytes[bytes.length - 1]]);
const refusalOf = (attempt: () => unknown) => {
  try {
    attempt();
  } catch (error) {
    return error instanceof WebmError ? error.refusal : error;
  }
  return undefined;
};

describe('WebmReader', () => {
  const whole = [
    ...PICTURE,
    // An element nothing is read of.
    ...element('ec', '0000000000'),
    ...cluster(1000, element('a3', block(0, KEY, 1)), element('a3', block(33, 0, 2))),
    ...cluster(
      2000,
      // The first shows as one to start from: it refers to no other.
      element('a0', element('a1', block(0, 0, 3)), element('9b', [33])),
      element('a0', element('a1', block(0xffff, 0, 4)), element('fb', [0xdf])),
    ),
  ];
  const frames = [
    [1000, true, 1],
    [1033, false, 2],
    [2000, true, 33],
    [1999, false, 0xdf],
  ];

  it('reads each frame with when it plays and whether a player may start there', () => {
    const reader = new WebmReader('picture');
    expect(seen(read(reader, whole))).toEqual(frames);
    reader.end();
    expect(reader.durationMs).toBe(1000);
  });

  it('reads the same however the bytes come', () => {
    const reader = new WebmReader('picture');
    expect(seen(whole.flatMap((byte) => read(reader, [byte])))).toEqual(frames);
    reader.end();
  });

  it('refuses what it does not join: tracks more than one, protected, of another kind or codec, a time not in milliseconds', () => {
    const of = (bytes: number[]) => refusalOf(() => read(new WebmReader('picture'), bytes));
    const head = [...EBML, ...SEGMENT];
    const picture = track(1, 'V_VP9');

    expect(of([...head, ...tracks(picture, picture)])).toBe(WebmRefusal.Unsupported);
    expect(of([...head, ...tracks(track(1, 'V_VP9', element('6d80', '00')))])).toBe(
      WebmRefusal.Unsupported,
    );
    expect(of([...head, ...tracks(track(1, 'V_MPEGH/ISO/HEVC'))])).toBe(WebmRefusal.Unsupported);
    expect(of(SOUND)).toBe(WebmRefusal.Unsupported);
    expect(of([...head, ...info('0f4241')])).toBe(WebmRefusal.Unsupported);
    // More to hold in memory than any frame is.
    expect(of([...PICTURE, ...hex('a31fffffff')])).toBe(WebmRefusal.Unsupported);
  });

  it('refuses what is no webm: other bytes, a frame before its track, a file cut short', () => {
    const of = (bytes: number[]) =>
      refusalOf(() => {
        const reader = new WebmReader('picture');
        read(reader, bytes);
        reader.end();
      });

    expect(of(hex('0000001c66747970'))).toBe(WebmRefusal.Unreadable);
    expect(of([...element('ec', '00'), ...PICTURE])).toBe(WebmRefusal.Unreadable);
    expect(of([...EBML, ...SEGMENT, ...cluster(0, element('a3', block(0, KEY, 1)))])).toBe(
      WebmRefusal.Unreadable,
    );
    expect(of([...PICTURE, ...tracks()])).toBe(WebmRefusal.Unreadable);
    expect(of(whole.slice(0, -1))).toBe(WebmRefusal.Unreadable);
    expect(of([...PICTURE, ...hex('ec8500')])).toBe(WebmRefusal.Unreadable);
    expect(of(EBML)).toBe(WebmRefusal.Unreadable);
  });
});

describe('WebmWriter', () => {
  function both() {
    const picture = new WebmReader('picture');
    const sound = new WebmReader('sound');
    read(picture, PICTURE);
    read(sound, SOUND);
    return { picture, sound, writer: new WebmWriter(picture, sound) };
  }
  const framesIn = (reader: WebmReader, atMs: number, flags: number, data: number) =>
    read(reader, cluster(atMs, element('a3', block(0, flags, data))));

  it('starts a cluster at each picture a player may start from, and says where each is', () => {
    const { picture, sound, writer } = both();
    const written: number[] = [...writer.head];
    const add = (frames: WebmFrame[]) => {
      for (const frame of frames) written.push(...(writer.add(frame) ?? []));
    };
    add(framesIn(picture, 0, KEY, 1));
    add(framesIn(sound, 5, KEY, 2));
    add(framesIn(picture, 40, 0, 3));
    const secondAt = written.length;
    add(framesIn(picture, 3000, KEY, 4));
    expect(written.length).toBeGreaterThan(secondAt);
    const second = written.length;
    const { bytes, patches } = writer.end();
    written.push(...bytes);
    for (const patch of patches) written.splice(patch.at, patch.bytes.length, ...patch.bytes);

    const file = Uint8Array.from(written);
    const view = new DataView(file.buffer);
    const find = (id: string, from = 0) => {
      const wanted = hex(id);
      for (let at = from; at < file.length; at += 1) {
        if (wanted.every((byte, i) => file[at + i] === byte)) return at;
      }
      return -1;
    };
    // The segment says its size: all that follows it.
    const segmentAt = find('18538067') + 12;
    expect(Number(view.getBigUint64(segmentAt - 8) & 0xffffffffffffffn)).toBe(
      file.length - segmentAt,
    );
    // The seek head leads to the cues, and they to the second cluster.
    const cuesAt = find('1c53bb6b', second);
    const seekCues = find('53ab01000000000000041c53bb6b');
    expect(Number(view.getBigUint64(seekCues + 14 + 10))).toBe(cuesAt - segmentAt);
    const lastPosition = file.length - 8;
    expect(Number(view.getBigUint64(lastPosition))).toBe(second - segmentAt);
    expect([...file.subarray(second, second + 4)]).toEqual(hex('1f43b675'));
    // The longest of the two said a second: the last frame says more.
    const duration = find('4489');
    expect(view.getFloat64(duration + 10)).toBe(3000);
  });

  it('starts a cluster also when its frames no longer count their time from it', () => {
    const { picture, sound, writer } = both();
    const [first] = framesIn(picture, 0, KEY, 1);
    const [near] = framesIn(sound, 30_000, KEY, 2);
    const [far] = framesIn(sound, 30_001, KEY, 3);
    if (first === undefined || near === undefined || far === undefined)
      throw new Error('No frame.');

    expect(writer.add(first)).toBeUndefined();
    expect(writer.add(near)).toBeUndefined();
    expect(writer.add(far)).toBeDefined();
  });

  it('writes a frame that plays before the start in a cluster at the start', () => {
    const { sound, picture, writer } = both();
    for (const frame of read(sound, cluster(0, element('a3', block(-7, KEY, 2)))))
      writer.add(frame);
    const [next] = framesIn(picture, 0, KEY, 1);
    if (next === undefined) throw new Error('No frame.');

    const written = writer.add(next) ?? [];

    // The cluster's id and size, then its time; the frame's own time, counted from it, at the end.
    expect([...written.slice(12, 29)]).toEqual(hex('e70100000000000008' + '00'.repeat(8)));
    expect([...written.slice(-4, -2)]).toEqual(hex('fff9'));
  });

  it('writes more frames and cues than a call takes arguments', () => {
    const { picture, writer } = both();
    let clusters = 0;
    for (let i = 0; i < 150_000; i += 1) {
      const [frame] = framesIn(picture, i % 60_000, KEY, 1);
      if (frame !== undefined && writer.add(frame) !== undefined) clusters += 1;
    }
    expect(clusters).toBe(149_999);
    expect(writer.end().bytes.length).toBeGreaterThan(150_000);
  });

  it('refuses two files with no track, and a picture no player can start from', () => {
    expect(
      refusalOf(() => new WebmWriter(new WebmReader('picture'), new WebmReader('sound'))),
    ).toBe(WebmRefusal.Unreadable);
    expect(refusalOf(() => both().writer.end())).toBe(WebmRefusal.Unreadable);
  });
});
