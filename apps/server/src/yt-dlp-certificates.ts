import { type FileHandle, open } from 'node:fs/promises';
import { promisify } from 'node:util';
import { inflate } from 'node:zlib';
import { describeFailure, type Logger } from './logger.ts';

// The builds of yt-dlp are PyInstaller's one-file programs: at their end is an archive, closed by a
// record that begins with these bytes, and in it the list of certificates yt-dlp carries.
const RECORD = Buffer.from('4d45490c0b0a0b0e', 'hex');
const RECORD_BYTES = 88;
// The record is followed, at most, by a signature.
const TAIL_BYTES = 64 * 1024;
const LIST = 'certifi/cacert.pem';
// Each length is the file's own word: one cut short, or not a yt-dlp, says anything.
const MOST_TABLE_BYTES = 4 * 1024 * 1024;
const MOST_LIST_BYTES = 8 * 1024 * 1024;
// An entry of the table: its length, where its bytes are, how many, how many unpacked, whether they
// are packed, its kind; its name fills the rest.
const ENTRY_HEAD_BYTES = 18;

const unpacked = promisify(inflate);

async function bytesAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, position);
  if (bytesRead !== length) throw new Error('The program ends before its archive does.');
  return buffer;
}

function* entriesOf(table: Buffer) {
  for (let at = 0; at + ENTRY_HEAD_BYTES <= table.length;) {
    const length = table.readUInt32BE(at);
    if (length < ENTRY_HEAD_BYTES || at + length > table.length) {
      throw new Error("The table of the program's archive is not one.");
    }
    yield {
      name: table
        .toString('utf8', at + ENTRY_HEAD_BYTES, at + length)
        .replace(/\0+$/, '')
        .replaceAll('\\', '/'),
      position: table.readUInt32BE(at + 4),
      length: table.readUInt32BE(at + 8),
      isPacked: table.readUInt8(at + 16) === 1,
    };
    at += length;
  }
}

// The list of certificates a yt-dlp carries, read out of the program itself: a build taken by an
// update may carry another than the shipped one.
export async function carriedCertificatesOf(program: string): Promise<string> {
  const file = await open(program);
  try {
    const { size } = await file.stat();
    const tailBytes = Math.min(size, TAIL_BYTES);
    const tail = await bytesAt(file, size - tailBytes, tailBytes);
    const found = tail.lastIndexOf(RECORD);
    if (found === -1 || found + RECORD_BYTES > tail.length) {
      throw new Error('The program holds no archive.');
    }
    const end = size - tailBytes + found + RECORD_BYTES;
    const start = end - tail.readUInt32BE(found + 8);
    const tableBytes = tail.readUInt32BE(found + 16);
    if (start < 0 || tableBytes > MOST_TABLE_BYTES) {
      throw new Error("The record of the program's archive is not one.");
    }
    const table = await bytesAt(file, start + tail.readUInt32BE(found + 12), tableBytes);
    for (const { name, position, length, isPacked } of entriesOf(table)) {
      if (name !== LIST) continue;
      if (length > MOST_LIST_BYTES) throw new Error("The program's list is far too long.");
      const bytes = await bytesAt(file, start + position, length);
      const list = isPacked ? await unpacked(bytes, { maxOutputLength: MOST_LIST_BYTES }) : bytes;
      return list.toString('utf8');
    }
    throw new Error("The program's archive holds no list of certificates.");
  } finally {
    await file.close();
  }
}

// The list each run of yt-dlp is given where the computer has certificates of its own (#862,
// docs/adr/0043): the program's and the computer's in one, since yt-dlp reads one list and never
// two. Undefined where there is nothing to add, or the program's cannot be read: it then runs with
// its own, as it always did.
export function certificatesForYtDlp({
  computer,
  logger,
}: {
  readonly computer: readonly string[];
  readonly logger: Logger;
}): (program: string) => Promise<string | undefined> {
  return async (program) => {
    if (computer.length === 0) return undefined;
    try {
      return [await carriedCertificatesOf(program), ...computer].join('\n');
    } catch (error) {
      logger.warn('yt_dlp_certificates_unread', { error: describeFailure(error) });
      return undefined;
    }
  };
}
