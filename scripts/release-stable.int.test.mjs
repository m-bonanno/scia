import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

// What a Monday's run of release.yml asks of semantic-release (#700): a stable made of develop,
// and the betas that go on after it. The real tool, on a repository whose remote is a folder.
const TOOL = fileURLToPath(
  new URL('../node_modules/semantic-release/bin/semantic-release.js', import.meta.url),
);
let folder;
let repo;
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const push = (subject) => {
  git('commit', '-q', '--allow-empty', '-m', subject);
  git('push', '-q', 'origin', 'develop');
};
const release = (...args) => {
  const { GITHUB_ACTIONS: _ci, GITHUB_TOKEN: _token, GH_TOKEN: _gh, ...env } = process.env;
  const url = pathToFileURL(join(folder, 'remote')).href;
  execFileSync(process.execPath, [TOOL, '--no-ci', '--repository-url', url, ...args], {
    cwd: repo,
    env,
    stdio: 'pipe',
  });
  return git('tag', '--points-at', 'HEAD').split('\n').filter(Boolean);
};

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'scia-stable-'));
  repo = join(folder, 'work');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'develop', join(folder, 'remote')]);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('config', 'user.name', 'a');
  git('config', 'user.email', 'a@example.com');
  git('remote', 'add', 'origin', join(folder, 'remote'));
  const releaserc = JSON.parse(
    await readFile(new URL('../.releaserc.json', import.meta.url), 'utf8'),
  );
  // All of the repository's own but what writes to GitHub.
  const plugins = releaserc.plugins.filter(
    (plugin) => [plugin].flat()[0] !== '@semantic-release/github',
  );
  writeFileSync(join(repo, '.releaserc.json'), JSON.stringify({ ...releaserc, plugins }));
  git('add', '.');
  git('commit', '-q', '-m', 'feat: the first');
  git('tag', 'v1.0.0');
  git('push', '-q', '--tags', 'origin', 'main');
  git('switch', '-q', '-c', 'develop');
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
});

it('makes a stable of what the betas tried, once, and counts the next beta from it', () => {
  push('feat: pause every download');
  expect(release()).toEqual(['v1.1.0-beta.1']);

  expect(release('--branches', 'develop')).toEqual(['v1.1.0', 'v1.1.0-beta.1']);
  expect(release('--branches', 'develop')).toEqual(['v1.1.0', 'v1.1.0-beta.1']);

  push('fix: keep the file');
  expect(release()).toEqual(['v1.1.1-beta.1']);
}, 60_000);

it('makes none of what nobody would notice', () => {
  push('docs: say it better');

  expect(release('--branches', 'develop')).toEqual([]);
}, 60_000);
