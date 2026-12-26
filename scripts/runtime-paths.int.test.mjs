import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const script = fileURLToPath(new URL('./runtime-paths.mjs', import.meta.url));

let box;
let repo;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const write = (file, text) => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
const commit = (message) => {
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', message);
};

// The script as the workflow runs it, in a checkout of the merge commit a pull request's run
// tests: cloned two commits deep, as `actions/checkout` with `fetch-depth: 2` clones it.
function runOnTheMerge(change, event = 'pull_request') {
  change();
  commit('the pull request');
  git(repo, 'checkout', '-q', 'develop');
  git(repo, 'merge', '-q', '--no-ff', '--no-edit', 'feature');
  const checkout = path.join(box, 'checkout');
  git(box, 'clone', '-q', '--depth', '2', `file://${repo}`, checkout);
  return execFileSync('node', [script], {
    cwd: checkout,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_EVENT_NAME: event },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

beforeEach(() => {
  box = mkdtempSync(path.join(tmpdir(), 'scia-runtime-paths-'));
  repo = path.join(box, 'repo');
  mkdirSync(repo);
  writeFileSync(path.join(box, 'gitconfig'), '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', path.join(box, 'gitconfig'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  for (const who of ['AUTHOR', 'COMMITTER']) {
    vi.stubEnv(`GIT_${who}_NAME`, 'Spec');
    vi.stubEnv(`GIT_${who}_EMAIL`, 'spec@scia.invalid');
  }

  git(repo, 'init', '-q', '-b', 'develop');
  write('README.md', '# Scia\n');
  write('docs/testing.md', '# Testing\n');
  write('apps/desktop/src/main.ts', 'export const main = 1;\n');
  commit('base');
  git(repo, 'checkout', '-q', '-b', 'feature');
});

afterEach(() => {
  rmSync(box, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('runtime-paths.mjs', () => {
  it('says runtime=false for a pull request that changes only docs', () => {
    const out = runOnTheMerge(() => {
      write('docs/testing.md', '# Testing, again\n');
      write('.claude/gotchas.md', '# Gotchas\n');
      write('README.md', '# Scia, again\n');
    });

    expect(out).toBe('runtime=false\n');
  });

  it('says runtime=true for a pull request that changes one runtime file beside docs', () => {
    const out = runOnTheMerge(() => {
      write('docs/testing.md', '# Testing, again\n');
      write('apps/desktop/src/main.ts', 'export const main = 2;\n');
    });

    expect(out).toBe('runtime=true\n');
  });

  it('says runtime=true for a runtime file moved under docs/: the file it leaves counts', () => {
    const out = runOnTheMerge(() => {
      git(repo, 'mv', 'apps/desktop/src/main.ts', 'docs/main.ts');
    });

    expect(out).toBe('runtime=true\n');
  });

  it('says runtime=true outside a pull request, whatever changed: a caller runs everything', () => {
    const out = runOnTheMerge(() => {
      write('docs/testing.md', '# Testing, again\n');
    }, 'workflow_dispatch');

    expect(out).toBe('runtime=true\n');
  });
});
