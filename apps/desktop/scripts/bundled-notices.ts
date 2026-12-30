import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PACKAGE_FOLDER = /^.*node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/;
const LICENCE_FILE = /^(?:licen[cs]e|copying|notice)/i;

interface PackageJson {
  readonly name: string;
  readonly version: string;
  readonly license?: string;
  readonly author?: string | { readonly name?: string };
  readonly homepage?: string;
}

function noticeOf(folder: string): string {
  const said = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as PackageJson;
  const { name, version, license, author, homepage } = said;
  const texts = readdirSync(folder)
    .filter((file) => LICENCE_FILE.test(file))
    .sort()
    .map((file) => readFileSync(join(folder, file), 'utf8').trim());
  if (texts.length === 0) {
    if (license === undefined) throw new Error(`${name} ${version} is bundled with no licence.`);
    const by = typeof author === 'string' ? author : author?.name;
    texts.push(
      `Its package has no licence text. It says: ${license}${by === undefined ? '' : `, by ${by}`}.`,
    );
  }
  const title = `${name} ${version}${license === undefined ? '' : ` (${license})`}`;
  return [title, homepage, '', ...texts].filter((line) => line !== undefined).join('\n');
}

// The licences of the packages whose code is in a bundle, named by the files it was made of:
// they ask to go wherever the code goes. A package with none at all stops the build.
export function noticesOf(files: Iterable<string>): string {
  const folders = new Set<string>();
  for (const file of files) {
    const [folder] = PACKAGE_FOLDER.exec(file.replace(/^\0/, '')) ?? [];
    if (folder !== undefined && existsSync(join(folder, 'package.json'))) folders.add(folder);
  }
  const notices = new Set([...folders].map(noticeOf));
  return `${[...notices].sort().join(`\n\n${'-'.repeat(80)}\n\n`)}\n`;
}

interface Metafile {
  readonly outputs: Readonly<
    Record<
      string,
      { readonly inputs: Readonly<Record<string, { readonly bytesInOutput: number }>> }
    >
  >;
}

// The files esbuild put in its outputs, not all it read: what it left out is not shipped.
export function filesIn({ outputs }: Metafile): string[] {
  return Object.values(outputs).flatMap(({ inputs }) =>
    Object.entries(inputs).flatMap(([file, { bytesInOutput }]) =>
      bytesInOutput > 0 ? [file] : [],
    ),
  );
}
