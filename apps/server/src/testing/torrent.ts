import { createHash } from 'node:crypto';

// A .torrent file of one made-up file, as bencode writes it: its `info` last, so that its hash is
// found here without reading it as Scia does.
export function torrentOf(name: string): Buffer {
  const text = (value: string) => `${String(Buffer.byteLength(value))}:${value}`;
  const info = `d6:lengthi1024e4:name${text(name)}12:piece lengthi16384e6:pieces20:${'p'.repeat(20)}e`;
  return Buffer.from(`d8:announce${text('http://tracker.example/announce')}4:info${info}e`);
}

export function hashOfTorrent(bytes: Buffer): string | undefined {
  const at = bytes.indexOf('4:infod');
  if (at === -1) return undefined;
  return createHash('sha1')
    .update(bytes.subarray(at + '4:info'.length, -1))
    .digest('hex');
}
