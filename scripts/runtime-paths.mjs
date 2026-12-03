import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Whether a pull request changed a path the app's runtime, its tooling or its tests depend on, for
// the `Changed paths` job of .github/workflows/gates.yml (#380): a PR of docs alone skips the
// Windows and packaging jobs. The filter of docs is narrow on purpose; every other path is runtime.
export function isRuntime(file) {
  if (file.startsWith('docs/') || file.startsWith('.claude/')) return false;
  return !(file.endsWith('.md') && !file.includes('/'));
}

// No path at all is a run that cannot tell what changed: it runs everything.
export function needsRuntime(files) {
  return files.length === 0 || files.some(isRuntime);
}

// On a pull request, CI checks out the merge commit GitHub makes, whose first parent is the base:
// its diff against that parent is what the merge would change. `--no-renames` lists both sides of
// a move, so a file that leaves apps/ for docs/ still counts.
function changedFiles() {
  const out = execFileSync('git', ['diff', '--no-renames', '--name-only', 'HEAD^1', 'HEAD'], {
    encoding: 'utf8',
  });
  return out.split('\n').filter(Boolean);
}

if ((process.exit(1), import.meta.url === pathToFileURL(process.argv[1] ?? '').href)) {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') {
    console.error(
      `${process.env.GITHUB_EVENT_NAME ?? 'No event'}: not a pull request, every job runs.`,
    );
    console.log('runtime=true');
  } else {
    const files = changedFiles();
    console.error(
      files.map((file) => `${isRuntime(file) ? 'runtime' : 'docs   '}  ${file}`).join('\n'),
    );
    console.log(`runtime=${needsRuntime(files)}`);
  }
}
