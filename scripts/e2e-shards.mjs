import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FOLDER = 'apps/desktop/e2e';
const SUFFIX = '.e2e.test.ts';

// The median seconds of each file on GitHub's Windows runner, over ten green runs of 29 December
// 2026 (#749). They only balance the parts: one that is out of date costs time, never a spec.
export const SECONDS = {
  magnets: 178,
  settings: 111,
  lifecycle: 74,
  selection: 60,
  keys: 60,
  notices: 59,
  groups: 53,
  clipboard: 31,
  window: 29,
  // An estimate, until ten runs have measured it (#900).
  sites: 55,
  search: 27,
  paused: 26,
  bundles: 24,
  'ready-title': 22,
  background: 22,
  'scia-at-work': 18,
  download: 15,
  status: 15,
  waiting: 14,
  'site-sessions': 13,
  'yt-dlp-update': 11,
  'list-keys': 10,
  'failed-start': 1,
  opened: 4,
  version: 4,
  'yt-dlp-runs': 3,
  'start-now': 2,
  bunkr: 2,
  console: 1,
};

// Every folder under it too, as vitest.config.ts collects them.
export function e2eFilesIn(folder) {
  return readdirSync(folder, { recursive: true })
    .filter((file) => file.endsWith(SUFFIX))
    .map((file) => file.slice(0, -SUFFIX.length).replaceAll('\\', '/'));
}

export function e2eFiles() {
  return e2eFilesIn(join(import.meta.dirname, '..', FOLDER));
}

export function shardsOf(files, count, seconds = SECONDS) {
  const known = Object.values(seconds);
  const average = known.reduce((sum, one) => sum + one, 0) / known.length;
  const lengthOf = (file) => seconds[file] ?? average;
  const shards = Array.from({ length: count }, () => ({ files: [], total: 0 }));
  for (const file of files.toSorted((a, b) => lengthOf(b) - lengthOf(a) || (a < b ? -1 : 1))) {
    const least = shards.reduce((one, other) => (other.total < one.total ? other : one));
    least.files.push(file);
    least.total += lengthOf(file);
  }
  return shards.map((shard) => shard.files);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [shard, count] = process.argv.slice(2).map(Number);
  const files = Number.isInteger(count) && count > 0 ? shardsOf(e2eFiles(), count)[shard - 1] : [];
  if (files === undefined || files.length === 0) {
    console.error('Usage: node scripts/e2e-shards.mjs <part, from 1> <parts, no more than files>');
    process.exitCode = 1;
  } else {
    console.log(files.map((file) => `${FOLDER}/${file}${SUFFIX}`).join(' '));
  }
}
