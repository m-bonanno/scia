// The picture and the sound of a page's video, offered as two webm files, made into one webm with
// nothing re-encoded (docs/adr/0040): the elements of EBML (RFC 8794) and Matroska (RFC 9559) read
// as the bytes come, and the frames of both written again in the order they play. The engine reads
// and writes; nothing here does.

export const WebmRefusal = {
  // What is not a webm as the standard writes one: a frame before its track, a file cut short.
  Unreadable: 'unreadable',
  // A webm, but not one Scia joins: more than one track, a codec it does not know, a protected one.
  Unsupported: 'unsupported',
} as const;
export type WebmRefusal = (typeof WebmRefusal)[keyof typeof WebmRefusal];

export class WebmError extends Error {
  override readonly name = 'WebmError';
  readonly refusal: WebmRefusal;

  constructor(refusal: WebmRefusal, message: string) {
    super(message);
    this.refusal = refusal;
  }
}

const unreadable = (message: string) => new WebmError(WebmRefusal.Unreadable, message);
const unsupported = (message: string) => new WebmError(WebmRefusal.Unsupported, message);

const Id = {
  Crc32: 0xbf,
  Ebml: 0x1a45dfa3,
  EbmlVersion: 0x4286,
  EbmlReadVersion: 0x42f7,
  EbmlMaxIdLength: 0x42f2,
  EbmlMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekId: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUid: 0x73c5,
  TrackType: 0x83,
  CodecId: 0x86,
  ContentEncodings: 0x6d80,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  ReferenceBlock: 0xfb,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
} as const;

// A site's file is as hostile as any: one frame of the largest picture is a few megabytes.
const MOST_ELEMENT_BYTES = 16 * 1024 * 1024;
// And of the elements inside one that is read whole: a real one has a few dozen.
const MOST_CHILDREN = 10_000;
// A millisecond, which webm's guidelines ask for and every site writes.
const SCALE = 1_000_000;

interface Header {
  readonly id: number;
  // Null for an element whose size is not known: it ends where the next one of its level starts.
  readonly size: number | null;
  readonly length: number;
}

function widthOf(first: number, most: number): number {
  const width = Math.clz32(first) - 23;
  if (width > most) throw unreadable('An element has no size as webm writes one.');
  return width;
}

function uintAt(bytes: Uint8Array, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i += 1) value = value * 256 + (bytes[i] ?? 0);
  return value;
}

// The header of the element at `at`; undefined while its bytes have not all come.
function headerAt(bytes: Uint8Array, at: number): Header | undefined {
  if (at >= bytes.length) return undefined;
  const idWidth = widthOf(bytes[at] ?? 0, 4);
  const sizeAt = at + idWidth;
  if (sizeAt >= bytes.length) return undefined;
  const first = bytes[sizeAt] ?? 0;
  const sizeWidth = widthOf(first, 8);
  const end = sizeAt + sizeWidth;
  if (end > bytes.length) return undefined;
  const marker = 2 ** (8 - sizeWidth);
  const size = (first % marker) * 256 ** (sizeWidth - 1) + uintAt(bytes, sizeAt + 1, end);
  // Every bit set says that the size is not known.
  const unknown =
    first % marker === marker - 1 && bytes.subarray(sizeAt + 1, end).every((byte) => byte === 0xff);
  if (!unknown && !Number.isSafeInteger(size)) throw unreadable('An element is too big.');
  return { id: uintAt(bytes, at, sizeAt), size: unknown ? null : size, length: end - at };
}

interface Child {
  readonly id: number;
  readonly start: number;
  readonly dataStart: number;
  readonly end: number;
}

// The elements inside a whole one.
function childrenOf(bytes: Uint8Array): Child[] {
  const children: Child[] = [];
  let at = 0;
  while (at < bytes.length) {
    const header = headerAt(bytes, at);
    if (header === undefined || header.size === null) throw unreadable('An element is cut short.');
    const dataStart = at + header.length;
    const end = dataStart + header.size;
    if (end > bytes.length) throw unreadable('An element runs past the one it is in.');
    if (children.length >= MOST_CHILDREN) throw unsupported('An element holds too many.');
    children.push({ id: header.id, start: at, dataStart, end });
    at = end;
  }
  return children;
}

function bytesOf(value: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let rest = value;
  for (let i = length - 1; i >= 0; i -= 1) {
    bytes[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return bytes;
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
}

const idBytes = (id: number) =>
  bytesOf(id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1);

// A size on eight bytes, whatever it is: a place written before what it says is known is then
// written over.
const sizeBytes = (size: number) => {
  const bytes = bytesOf(size, 8);
  bytes[0] = 1;
  return bytes;
};

// Its parts as a list: a call takes no more than some hundred thousand arguments, and a long video
// has more frames and cues than that.
function elementOf(id: number, parts: readonly Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  return joined([idBytes(id), sizeBytes(size), ...parts]);
}
const element = (id: number, ...parts: readonly Uint8Array[]) => elementOf(id, parts);

const uint = (id: number, value: number) => element(id, bytesOf(value, 8));
const text = (id: number, value: string) =>
  element(
    id,
    Uint8Array.from(value, (letter) => letter.charCodeAt(0)),
  );
function float(id: number, value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, value);
  return element(id, bytes);
}

export type WebmKind = 'picture' | 'sound';

// Webm's codecs, the ones a browser plays in it.
const CODECS: Readonly<Record<WebmKind, ReadonlySet<string>>> = {
  picture: new Set(['V_VP8', 'V_VP9', 'V_AV1']),
  sound: new Set(['A_OPUS', 'A_VORBIS']),
};
const TYPE: Readonly<Record<WebmKind, number>> = { picture: 1, sound: 2 };
const NUMBER: Readonly<Record<WebmKind, number>> = { picture: 1, sound: 2 };

// One frame, or a few laced together, as its element stands but for its track.
export interface WebmFrame {
  readonly kind: WebmKind;
  readonly atMs: number;
  // A player may start here.
  readonly key: boolean;
  readonly bytes: Uint8Array;
  // Where, in `bytes`, its two bytes of time are.
  readonly timeAt: number;
}

// One of the two files, read as its bytes come.
export class WebmReader {
  readonly #kind: WebmKind;
  #rest: Uint8Array = new Uint8Array(0);
  // Bytes still to come of an element nothing is read of.
  #skip = 0;
  #begun = false;
  #track: Uint8Array | undefined;
  #durationMs = 0;
  #clusterMs: number | undefined;

  constructor(kind: WebmKind) {
    this.#kind = kind;
  }

  // Its track as the joined file has it; undefined until it was read.
  get track(): Uint8Array | undefined {
    return this.#track;
  }

  get durationMs(): number {
    return this.#durationMs;
  }

  push(bytes: Uint8Array): WebmFrame[] {
    const skipped = Math.min(this.#skip, bytes.length);
    this.#skip -= skipped;
    const come = bytes.subarray(skipped);
    const all = this.#rest.length === 0 ? come : joined([this.#rest, come]);
    const frames: WebmFrame[] = [];
    let at = 0;
    for (;;) {
      const header = headerAt(all, at);
      if (header === undefined) break;
      if (!this.#begun && header.id !== Id.Ebml) throw unreadable('The file is not a webm.');
      this.#begun = true;
      const dataStart = at + header.length;
      // The two whose contents are read in turn: what is inside them is known by its own id.
      if (header.id === Id.Segment || header.id === Id.Cluster) {
        if (header.id === Id.Cluster) this.#clusterMs = undefined;
        at = dataStart;
        continue;
      }
      if (header.size === null) throw unsupported('An element says no size.');
      const end = dataStart + header.size;
      if (!this.#reads(header.id)) {
        at = Math.min(end, all.length);
        this.#skip = end - at;
        if (this.#skip > 0) break;
        continue;
      }
      if (header.size > MOST_ELEMENT_BYTES) throw unsupported('An element to read is too big.');
      if (end > all.length) break;
      const frame = this.#take(header.id, all.subarray(dataStart, end));
      if (frame !== undefined) frames.push(frame);
      at = end;
    }
    this.#rest = all.slice(at);
    return frames;
  }

  // The file ended: a whole one leaves nothing in the middle.
  end(): void {
    if (this.#rest.length > 0 || this.#skip > 0 || this.#track === undefined) {
      throw unreadable('The file is cut short.');
    }
  }

  #reads(id: number): boolean {
    return (
      id === Id.Info ||
      id === Id.Tracks ||
      id === Id.Timestamp ||
      id === Id.SimpleBlock ||
      id === Id.BlockGroup
    );
  }

  #take(id: number, data: Uint8Array): WebmFrame | undefined {
    if (id === Id.Info) this.#info(data);
    else if (id === Id.Tracks) this.#tracks(data);
    else if (id === Id.Timestamp) this.#clusterMs = uintAt(data, 0, data.length);
    else if (id === Id.SimpleBlock) return this.#block(Id.SimpleBlock, data);
    else return this.#group(data);
    return undefined;
  }

  #info(data: Uint8Array): void {
    for (const { id, dataStart, end } of childrenOf(data)) {
      if (id === Id.TimestampScale && uintAt(data, dataStart, end) !== SCALE) {
        throw unsupported('The file does not count in milliseconds.');
      }
      if (id !== Id.Duration) continue;
      const view = new DataView(data.buffer, data.byteOffset + dataStart, end - dataStart);
      const said =
        end - dataStart === 4 ? view.getFloat32(0) : end - dataStart === 8 ? view.getFloat64(0) : 0;
      if (Number.isFinite(said) && said > 0) this.#durationMs = said;
    }
  }

  #tracks(data: Uint8Array): void {
    const entries = childrenOf(data).filter((child) => child.id === Id.TrackEntry);
    const [entry] = entries;
    if (entry === undefined) throw unreadable('The file has no track.');
    if (entries.length > 1) throw unsupported('The file has more than one track.');
    const track = data.subarray(entry.dataStart, entry.end);
    const kept: Uint8Array[] = [];
    let type = 0;
    let codec = '';
    for (const { id, start, dataStart, end } of childrenOf(track)) {
      if (id === Id.ContentEncodings) throw unsupported('The track is protected or packed.');
      if (id === Id.TrackType) type = uintAt(track, dataStart, end);
      if (id === Id.CodecId)
        codec = String.fromCharCode(...track.subarray(dataStart, Math.min(end, dataStart + 32)));
      // Its number is written anew, and with it what a checksum would count.
      if (id !== Id.TrackNumber && id !== Id.TrackUid && id !== Id.Crc32)
        kept.push(track.subarray(start, end));
    }
    if (type !== TYPE[this.#kind] || !CODECS[this.#kind].has(codec)) {
      throw unsupported('The track is not the one the page said.');
    }
    const number = NUMBER[this.#kind];
    this.#track = element(
      Id.TrackEntry,
      uint(Id.TrackNumber, number),
      uint(Id.TrackUid, number),
      ...kept,
    );
  }

  // A block's own bytes: its track, two bytes of time counted from its cluster's, its flags.
  #timeOf(data: Uint8Array, at: number): number {
    if (this.#track === undefined || this.#clusterMs === undefined) {
      throw unreadable('A frame comes before what says how to read it.');
    }
    if (data.length < at + 4) throw unreadable('A frame is cut short.');
    if (((data[at] ?? 0) & 0x80) === 0) throw unsupported('The track has too big a number.');
    return this.#clusterMs + new DataView(data.buffer, data.byteOffset + at + 1, 2).getInt16(0);
  }

  #block(id: number, data: Uint8Array): WebmFrame {
    const atMs = this.#timeOf(data, 0);
    const bytes = element(id, data);
    const start = bytes.length - data.length;
    bytes[start] = 0x80 | NUMBER[this.#kind];
    return { kind: this.#kind, atMs, key: ((data[3] ?? 0) & 0x80) !== 0, bytes, timeAt: start + 1 };
  }

  #group(data: Uint8Array): WebmFrame {
    const children = childrenOf(data);
    const block = children.find((child) => child.id === Id.Block);
    if (block === undefined) throw unreadable('A group of blocks has none.');
    const atMs = this.#timeOf(data, block.dataStart);
    const bytes = element(Id.BlockGroup, data);
    const start = bytes.length - data.length + block.dataStart;
    bytes[start] = 0x80 | NUMBER[this.#kind];
    const key = children.every((child) => child.id !== Id.ReferenceBlock);
    return { kind: this.#kind, atMs, key, bytes, timeAt: start + 1 };
  }
}

// What is written over a place left for it, once it is known.
export interface WebmPatch {
  readonly at: number;
  readonly bytes: Uint8Array;
}

// A cluster is held whole until it is written: half a minute at most, as its frames count their
// time in two bytes, and this much.
const MOST_CLUSTER_MS = 30_000;
const MOST_CLUSTER_BYTES = 32 * 1024 * 1024;
const MOST_CLUSTER_FRAMES = 10_000;

// The joined file: its head, then its clusters as the frames of both come in the order they play,
// then its end, with what to write over the head.
export class WebmWriter {
  readonly head: Uint8Array;
  // Where what is inside the segment starts: every place in it is counted from there.
  readonly #segmentAt: number;
  readonly #cuesSeekAt: number;
  readonly #durationAt: number;
  #position: number;
  #durationMs: number;
  #frames: WebmFrame[] = [];
  #heldBytes = 0;
  readonly #cues: Uint8Array[] = [];

  constructor(picture: WebmReader, sound: WebmReader) {
    if (picture.track === undefined || sound.track === undefined) {
      throw unreadable('A file has no track.');
    }
    this.#durationMs = Math.max(picture.durationMs, sound.durationMs);
    const file = element(
      Id.Ebml,
      uint(Id.EbmlVersion, 1),
      uint(Id.EbmlReadVersion, 1),
      uint(Id.EbmlMaxIdLength, 4),
      uint(Id.EbmlMaxSizeLength, 8),
      text(Id.DocType, 'webm'),
      uint(Id.DocTypeVersion, 4),
      uint(Id.DocTypeReadVersion, 2),
    );
    const segment = element(Id.Segment);
    const info = element(
      Id.Info,
      uint(Id.TimestampScale, SCALE),
      text(Id.MuxingApp, 'Scia'),
      text(Id.WritingApp, 'Scia'),
      float(Id.Duration, 0),
    );
    const tracks = element(Id.Tracks, picture.track, sound.track);
    const seek = (id: number, position: number) =>
      element(Id.Seek, element(Id.SeekId, idBytes(id)), uint(Id.SeekPosition, position));
    const seekHead = (infoAt: number) =>
      element(
        Id.SeekHead,
        seek(Id.Info, infoAt),
        seek(Id.Tracks, infoAt + info.length),
        seek(Id.Cues, 0),
      );
    const seeks = seekHead(seekHead(0).length);
    this.head = joined([file, segment, seeks, info, tracks]);
    this.#segmentAt = file.length + segment.length;
    this.#cuesSeekAt = this.#segmentAt + seeks.length - 8;
    this.#durationAt = this.#segmentAt + seeks.length + info.length - 8;
    this.#position = this.head.length;
  }

  // The next frame of the two, in the order they play: the cluster before it, once it is whole.
  add(frame: WebmFrame): Uint8Array | undefined {
    const [first] = this.#frames;
    const starts =
      first !== undefined &&
      ((frame.kind === 'picture' && frame.key) ||
        Math.abs(frame.atMs - first.atMs) > MOST_CLUSTER_MS ||
        this.#frames.length >= MOST_CLUSTER_FRAMES ||
        this.#heldBytes + frame.bytes.length > MOST_CLUSTER_BYTES);
    const whole = starts ? this.#cluster() : undefined;
    this.#frames.push(frame);
    this.#heldBytes += frame.bytes.length;
    this.#durationMs = Math.max(this.#durationMs, frame.atMs);
    return whole;
  }

  end(): { readonly bytes: Uint8Array; readonly patches: readonly WebmPatch[] } {
    const last = this.#cluster();
    if (this.#cues.length === 0) throw unreadable('No picture can be started from.');
    const cuesAt = this.#position;
    const cues = elementOf(Id.Cues, this.#cues);
    const duration = new Uint8Array(8);
    new DataView(duration.buffer).setFloat64(0, this.#durationMs);
    return {
      bytes: joined([last, cues]),
      patches: [
        {
          at: this.#segmentAt - 8,
          bytes: sizeBytes(cuesAt + cues.length - this.#segmentAt),
        },
        { at: this.#cuesSeekAt, bytes: bytesOf(cuesAt - this.#segmentAt, 8) },
        { at: this.#durationAt, bytes: duration },
      ],
    };
  }

  #cluster(): Uint8Array {
    const frames = this.#frames;
    const [first] = frames;
    if (first === undefined) return new Uint8Array(0);
    // A cluster has no time before the start; a frame may, counted from it.
    const from = Math.max(0, first.atMs);
    for (const { atMs, bytes, timeAt } of frames) {
      new DataView(bytes.buffer, bytes.byteOffset + timeAt, 2).setInt16(0, atMs - from);
    }
    if (first.kind === 'picture' && first.key) {
      this.#cues.push(
        element(
          Id.CuePoint,
          uint(Id.CueTime, from),
          element(
            Id.CueTrackPositions,
            uint(Id.CueTrack, NUMBER.picture),
            uint(Id.CueClusterPosition, this.#position - this.#segmentAt),
          ),
        ),
      );
    }
    const cluster = elementOf(Id.Cluster, [
      uint(Id.Timestamp, from),
      ...frames.map((frame) => frame.bytes),
    ]);
    this.#position += cluster.length;
    this.#frames = [];
    this.#heldBytes = 0;
    return cluster;
  }
}
