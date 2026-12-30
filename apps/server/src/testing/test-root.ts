import { X509Certificate } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestAuthority, testAuthority } from './self-signed.ts';

type Run = (program: string, args: readonly string[]) => Promise<unknown>;

// What would give the engine a list of certificates by another road: with one of them set, a
// download from the test root's host proves nothing.
const OTHER_ROADS = [
  'NODE_USE_SYSTEM_CA',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
] as const;

// How a system is told to trust a certificate, and to stop: of the whole machine, since the
// person's own list asks in a window on Windows.
const SYSTEMS: Partial<
  Record<
    NodeJS.Platform,
    (certificate: { readonly file: string; readonly sha1: string }) => {
      readonly install: readonly (readonly [string, ...string[]])[];
      readonly remove: readonly (readonly [string, ...string[]])[];
    }
  >
> = {
  win32: ({ file, sha1 }) => ({
    install: [['certutil', '-addstore', '-f', 'Root', file]],
    remove: [['certutil', '-delstore', 'Root', sha1]],
  }),
  linux: ({ file, sha1 }) => {
    const kept = `/usr/local/share/ca-certificates/scia-${sha1}.crt`;
    return {
      install: [
        ['sudo', 'cp', file, kept],
        ['sudo', 'update-ca-certificates'],
      ],
      remove: [
        ['sudo', 'rm', '-f', kept],
        ['sudo', 'update-ca-certificates', '--fresh'],
      ],
    };
  },
};

export interface TestRoot {
  readonly authority: TestAuthority;
  remove(): Promise<void>;
}

// An authority the whole machine trusts, as an antivirus installs one (#862). On a CI runner alone,
// which is thrown away: whoever held its key could sign any site for the computer that trusts it.
export async function installTestRoot({
  env,
  platform,
  run,
}: {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly run: Run;
}): Promise<TestRoot> {
  if (env.CI !== 'true') {
    throw new Error(
      'A test root is installed on a CI runner only, never on a computer of a person.',
    );
  }
  const set = OTHER_ROADS.filter((name) => env[name] !== undefined);
  if (set.length > 0) {
    throw new Error(`With ${set.join(', ')} set, the test root would prove nothing.`);
  }
  const commandsOf = SYSTEMS[platform];
  if (commandsOf === undefined) throw new Error(`No way to install a root on ${platform}.`);

  const authority = testAuthority();
  const folder = await mkdtemp(join(tmpdir(), 'scia-test-root-'));
  const file = join(folder, 'root.crt');
  const sha1 = new X509Certificate(authority.cert).fingerprint.replaceAll(':', '');
  const { install, remove } = commandsOf({ file, sha1 });
  const all = async (commands: typeof install) => {
    for (const [program, ...args] of commands) await run(program, args);
  };
  try {
    await writeFile(file, authority.cert);
    await all(install);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return { authority, remove: () => all(remove) };
}
