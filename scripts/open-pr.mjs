import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Opens the pull request of the current branch, as docs/development/git-flow.md, "A pull request",
// says: `npm run pr:open -- "<title>" [--label <name>]…`.

const BASE = 'develop';

const TYPE_LABELS = { feat: 'enhancement', fix: 'bug', hotfix: 'bug', docs: 'docs', test: 'test' };
const OTHER_TYPE_LABEL = 'chore';

// Every label that names a PR's type: one of them is on every PR (scripts/claude-guard.mjs reads it).
export const TYPE_LABEL_NAMES = new Set([...Object.values(TYPE_LABELS), OTHER_TYPE_LABEL]);

const under =
  (...prefixes) =>
  (file) =>
    prefixes.some((prefix) => file.startsWith(prefix));

// A configuration of the tooling: every file at the root but its Markdown.
const isRootTooling = (file) => !file.includes('/') && !file.endsWith('.md');

// The area labels the paths tell. A label no path tells (`area:integrations`, `accessibility`) is
// given by hand.
const AREAS = [
  { label: 'area:engine', holds: under('apps/server/', 'packages/core/') },
  { label: 'area:desktop', holds: under('apps/desktop/') },
  { label: 'area:renderer', holds: under('apps/renderer/') },
  { label: 'area:extension', holds: under('apps/extension/') },
  {
    label: 'area:ci',
    holds: (file) =>
      isRootTooling(file) ||
      under(
        '.github/',
        '.husky/',
        'scripts/',
        'docs/development/',
        '.claude/agents/',
        '.claude/commands/',
        '.claude/settings.json',
      )(file),
  },
];

export const typeOf = (title) => /^(\w+)/.exec(title)?.[1] ?? '';

export function labelsOf({ title, paths, extra = [] }) {
  const type = TYPE_LABELS[typeOf(title)] ?? OTHER_TYPE_LABEL;
  const areas = AREAS.filter((area) => paths.some(area.holds)).map((area) => area.label);
  return [...new Set([type, ...areas, ...extra])];
}

export function bodyFileOf(root, branch) {
  return path.join(root, '.claude', 'pr-bodies', `${branch}.md`);
}

export function createArgs({ title, bodyFile, labels }) {
  return [
    'pr',
    'create',
    '--base',
    BASE,
    '--title',
    title,
    '--body-file',
    bodyFile,
    '--assignee',
    '@me',
    '--label',
    labels.join(','),
  ];
}

// The commitlint of the repository, run as the `Conventional title` check runs it.
export function checkTitle(title, root) {
  const cli = createRequire(import.meta.url).resolve('@commitlint/cli/cli.js');
  const run = spawnSync(process.execPath, [cli], { cwd: root, input: title, encoding: 'utf8' });
  return { ok: run.status === 0, report: `${run.stdout}${run.stderr}`.trim() };
}

// pr:open, with what it reads and starts handed in, so that a spec can hold it. It answers the
// process's exit code.
export function main({
  argv,
  root,
  git,
  gh,
  check = checkTitle,
  exists = existsSync,
  error = console.error,
}) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { label: { type: 'string', multiple: true } },
  });
  if (positionals.length !== 1) {
    error('Usage: npm run pr:open -- "<title>" [--label <name>]…');
    return 1;
  }
  const [title] = positionals;

  const verdict = check(title, root);
  if (!verdict.ok) {
    error(verdict.report);
    return 1;
  }

  const bodyFile = bodyFileOf(root, git('branch', '--show-current'));
  if (!exists(bodyFile)) {
    error(`No body at ${bodyFile}: write it from the template first.`);
    return 1;
  }

  git('fetch', '--quiet', 'origin', BASE);
  // Three dots: what the branch changed since it left develop, not what develop did since.
  const paths = git('diff', '--name-only', `origin/${BASE}...HEAD`).split('\n').filter(Boolean);
  gh(createArgs({ title, bodyFile, labels: labelsOf({ title, paths, extra: values.label }) }));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  process.exitCode = main({
    argv: process.argv.slice(2),
    root,
    git: (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim(),
    gh: (args) => execFileSync('gh', args, { cwd: root, stdio: 'inherit' }),
  });
}
