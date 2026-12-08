import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Whether the team's verdict on a branch holds across a merge of develop into it
// (docs/development/review-flow.md, "Rules"): `npm run check:merge [-- <merge>]`, HEAD by default.

// A dependency's upgrade writes a lockfile diff past the default megabyte of output.
const maxBuffer = 256 * 1024 * 1024;

function gitIn(cwd) {
  return (args, input) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', input, maxBuffer }).trim();
}

// The branch's own change, without the lines of develop around it: an entry appended next to
// develop's own appended entry keeps its id, where three lines of context would change it.
function ownChangeId(git, range, file) {
  const diff = git([
    'diff',
    '--no-ext-diff',
    '--no-color',
    '-U0',
    ...range,
    '--',
    `:(literal)${file}`,
  ]);
  return git(['patch-id', '--stable'], diff).split(' ')[0] ?? '';
}

// The files whose own change the merge changed: where a line can be left twice, or put back. Beyond
// develop, a merge git makes by itself changes only files the branch changed, or the name develop
// gave one of them: such a file is named under the branch's name, its own diff gone.
function filesChanged(git, before, after) {
  const files = git(['diff', '--no-ext-diff', '--name-only', '-z', ...before])
    .split('\0')
    .filter(Boolean);
  return files.filter((file) => ownChangeId(git, before, file) !== ownChangeId(git, after, file));
}

// The merge git makes by itself, under the attributes the merge was made with: undefined when it
// stops on a conflict.
function automaticTree(cwd, head, develop) {
  const run = spawnSync(
    'git',
    [`--attr-source=${head}`, 'merge-tree', '--write-tree', head, develop],
    { cwd, encoding: 'utf8', maxBuffer },
  );
  if (run.status === 0) return run.stdout.trim();
  if (run.status === 1) return undefined;
  throw new Error(`git merge-tree failed: ${run.stderr.trim()}`);
}

// The names develop gave the files it renamed since the branch left it, by their old names: the
// read of a file named under the branch's name then shows where its lines went, not a deletion.
function renamesOf(git, head, develop, files) {
  const fields = git(['diff', '--no-ext-diff', '-M', '--name-status', '-z', `${head}...${develop}`])
    .split('\0')
    .filter(Boolean);
  const renames = {};
  for (let at = 0; at < fields.length; at += 1) {
    const status = fields[at];
    if (status.startsWith('R')) {
      const [from, to] = [fields[at + 1], fields[at + 2]];
      if (files.includes(from)) renames[from] = to;
      at += 2;
    } else if (status.startsWith('C')) at += 2;
    else at += 1;
  }
  return renames;
}

export function checkMerge(cwd, merge = 'HEAD') {
  const git = gitIn(cwd);
  const [commit, head, develop, ...others] = git(['rev-list', '--parents', '-n', '1', merge]).split(
    ' ',
  );
  if (!head || !develop || others.length > 0)
    throw new Error(`${merge} is not a merge of two commits`);

  const tree = git(['rev-parse', `${commit}^{tree}`]);
  const byHand = automaticTree(cwd, head, develop) !== tree;
  const files = filesChanged(git, [`${develop}...${head}`], [develop, commit]);
  const outcome = byHand ? 'by-hand' : files.length === 0 ? 'carries' : 'changed';
  const renames = renamesOf(git, head, develop, files);
  return { outcome, merge: commit, head, develop, files, renames };
}

const short = (sha) => sha.slice(0, 7);

// One word for the shell, and no pathspec magic for git: a path can start with a colon.
const literal = (file) => `'${`:(literal)${file}`.replaceAll("'", "'\\''")}'`;

export function messageOf({ outcome, merge, head, develop, files, renames = {} }) {
  const rule = '(docs/development/review-flow.md, "Rules")';
  const after = `after an approval, the tech lead does ${rule}.`;
  if (outcome === 'carries') {
    return `${short(merge)} brought in ${short(develop)} and changed nothing of the branch's own diff: the verdict on ${short(head)} holds for ${short(merge)}, and CI on it decides ${rule}.`;
  }
  if (outcome === 'changed') {
    const named = files
      .map((file) => (renames[file] ? `${file} (develop renamed it ${renames[file]})` : file))
      .join(' ');
    const paths = files
      .flatMap((file) => [file, renames[file]].filter(Boolean))
      .map(literal)
      .join(' ');
    return `${short(merge)} changed the branch's own diff in ${named}. Read what the merge brought there for a line left twice or put back, \`git diff ${short(head)} ${short(merge)} -- ${paths}\`; ${after}`;
  }
  return `${short(merge)} is not the merge git makes by itself: a conflict resolved by hand, or a merge edited. Read the hand's work, \`git show --remerge-diff ${short(merge)}\`; ${after}`;
}

export function exitCodeOf({ outcome }) {
  return outcome === 'carries' ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = checkMerge(root, process.argv[2]);
  console.log(messageOf(result));
  process.exitCode = exitCodeOf(result);
}
