const TIMESCALE_AT = 16;

// The same file, byte for byte, its header saying it lasts so many seconds (#728).
export function lasting(bytes: Buffer, seconds: number): Buffer {
  const said = Buffer.from(bytes);
  const at = said.indexOf('mvhd') + TIMESCALE_AT;
  said.writeUInt32BE(seconds * said.readUInt32BE(at), at + 4);
  return said;
}
