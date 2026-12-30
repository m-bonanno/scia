import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordingLogger, scratchFolder } from './testing/scratch.ts';
import { testAuthority } from './testing/self-signed.ts';
import { certificatesForYtDlp } from './yt-dlp-certificates.ts';

interface Entry {
  readonly name: string;
  readonly bytes: Buffer;
  readonly isPacked?: boolean;
  // What the table says of it, when that is not the truth.
  readonly saysLength?: number;
  readonly saysEntryLength?: number;
}

const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};

// A one-file program as PyInstaller makes it: a program, then the archive's files, its table and
// its record, then what may follow, as a signature does.
function programOf(
  entries: readonly Entry[],
  { saysTableLength, saysLength }: { saysTableLength?: number; saysLength?: number } = {},
): Buffer {
  const stored = entries.map(({ bytes, isPacked = true }) =>
    isPacked ? deflateSync(bytes) : bytes,
  );
  const table = Buffer.concat(
    entries.map(({ name, bytes, isPacked = true, ...says }, index) => {
      const position = stored.slice(0, index).reduce((sum, each) => sum + each.length, 0);
      const padded = Buffer.from(name.padEnd(Math.ceil((name.length + 1) / 16) * 16, '\0'));
      return Buffer.concat([
        uint32(says.saysEntryLength ?? 18 + padded.length),
        uint32(position),
        uint32(says.saysLength ?? stored[index]!.length),
        uint32(bytes.length),
        Buffer.from([isPacked ? 1 : 0, 'x'.charCodeAt(0)]),
        padded,
      ]);
    }),
  );
  const files = Buffer.concat(stored);
  const record = Buffer.concat([
    Buffer.from('4d45490c0b0a0b0e', 'hex'),
    uint32(saysLength ?? files.length + table.length + 88),
    uint32(files.length),
    uint32(saysTableLength ?? table.length),
    uint32(312),
    Buffer.alloc(64),
  ]);
  return Buffer.concat([Buffer.alloc(5_000, 'MZ'), files, table, record, Buffer.alloc(900, 7)]);
}

const LIST = 'certifi/cacert.pem';
const another: Entry = { name: 'base_library.zip', bytes: Buffer.from('another file') };
const certificatesIn = (list: string | undefined) =>
  (list?.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []).map((each) =>
    each.replace(/\s/g, ''),
  );
const alone = (cert: string) => certificatesIn(cert)[0];

describe('the certificates a run of yt-dlp is given (#938)', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let logger: ReturnType<typeof recordingLogger>;
  beforeEach(async () => {
    folder = await scratchFolder();
    logger = recordingLogger();
  });
  afterEach(() => folder.remove());

  async function program(bytes: Buffer, name = 'yt-dlp'): Promise<string> {
    const path = join(folder.path, name);
    await writeFile(path, bytes);
    return path;
  }
  // No line end after the last, as a list may end.
  const listOf = (...certs: readonly string[]) => Buffer.from(certs.join('').trimEnd());

  it.each([
    ['packed', LIST, true],
    ['as it is', LIST, false],
    ['named as Windows names a file', 'certifi\\cacert.pem', true],
  ])("are the program's own, %s, and the computer's", async (_how, name, isPacked) => {
    const [first, second, computers] = [testAuthority(), testAuthority(), testAuthority()];
    const path = await program(
      programOf([another, { name, isPacked, bytes: listOf(first.cert, second.cert) }, another]),
    );

    const given = await certificatesForYtDlp({ computer: [computers.cert], logger })(path);

    expect(certificatesIn(given)).toEqual(
      [first, second, computers].map(({ cert }) => alone(cert)),
    );
    expect(logger.lines).toEqual([]);
  });

  it('are those of the very program that runs', async () => {
    const [shipped, updated, computers] = [testAuthority(), testAuthority(), testAuthority()];
    const given = certificatesForYtDlp({ computer: [computers.cert], logger });

    for (const each of [shipped, updated]) {
      const path = await program(programOf([{ name: LIST, bytes: listOf(each.cert) }]));
      expect(certificatesIn(await given(path))).toEqual(
        [each, computers].map(({ cert }) => alone(cert)),
      );
    }
  });

  it('are none, and nothing is read, where the computer has none', async () => {
    const given = certificatesForYtDlp({ computer: [], logger });

    expect(await given(join(folder.path, 'not-there'))).toBeUndefined();
    expect(logger.lines).toEqual([]);
  });

  const listed: Entry = { name: LIST, bytes: Buffer.alloc(3_000, 'x') };
  const whole = programOf([listed]);
  it.each([
    ['holds no archive', Buffer.alloc(100_000, 'MZ')],
    ['is empty', Buffer.alloc(0)],
    ['is cut short in its record', whole.subarray(0, whole.length - 940)],
    ['lost its start', whole.subarray(-1_050)],
    ['carries no list', programOf([another])],
    ['says a table longer than it may be', programOf([listed], { saysTableLength: 0x7fffffff })],
    ['says a table past its end', programOf([listed], { saysTableLength: 100_000 })],
    ['says an archive longer than itself', programOf([listed], { saysLength: 0x7fffffff })],
    ['has an entry of no length', programOf([{ ...another, saysEntryLength: 0 }, listed])],
    ['has an entry past the table', programOf([{ ...another, saysEntryLength: 9_999 }, listed])],
    ['says a list longer than it may be', programOf([{ ...listed, saysLength: 0x7fffffff }])],
    ['has a list that does not unpack', programOf([{ ...listed, saysLength: 5 }])],
    [
      'has a list that unpacks without end',
      programOf([{ name: LIST, bytes: Buffer.alloc(9 * 1024 * 1024) }]),
    ],
  ])('are none where the program %s, and the log says it, with no path', async (_what, bytes) => {
    const path = await program(bytes);

    const given = certificatesForYtDlp({ computer: [testAuthority().cert], logger });

    expect(await given(path)).toBeUndefined();
    expect(logger.lines).toHaveLength(1);
    expect(logger.lines[0]).toContain('yt_dlp_certificates_unread');
    expect(logger.lines[0]).not.toContain('scia-test-');
  });
});
