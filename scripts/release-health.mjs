import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// What the Release watch says is wrong, besides a merge with no run at all: a run on develop's head
// that failed, and a tag semantic-release pushed without its release or its notes. #160 failed three
// runs in a row and was seen by chance (#185; docs/development/release-flow.md).
export function releaseProblems({ headRun, releasing = false, tags, releases, notes }) {
  const problems = [];
  // Every end but success released nothing: a failure, a workflow that did not start, a job past its
  // time limit, a cancellation. A run still going has no conclusion yet.
  const conclusion = headRun?.conclusion;
  if (conclusion !== undefined && conclusion !== null && conclusion !== 'success') {
    problems.push(`The newest Release run on develop’s head ended ${conclusion}: ${headRun.url}`);
  }
  // A run still going may have pushed its tag and not yet made its release: the next watch reads it.
  for (const tag of releasing ? [] : tags) {
    if (!releases.includes(tag)) problems.push(`The tag ${tag} has no GitHub release.`);
    if (!notes.includes(tag)) {
      problems.push(`The tag ${tag} has no notes (refs/notes/semantic-release-${tag}).`);
    }
  }
  return problems;
}

const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const lines = (text) => text.split('\n').filter((line) => line !== '');

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const repo = process.env.REPO;
  const head = gh('api', `repos/${repo}/branches/develop`, '--jq', '.commit.sha');
  const run = JSON.parse(
    gh(
      'api',
      `repos/${repo}/actions/workflows/release.yml/runs?head_sha=${head}&per_page=1`,
      '--jq',
      '.workflow_runs[0] // null | if . == null then "null" else {conclusion, url: .html_url} | tojson end',
    ),
  );
  // Asked before the tags: a run that ends in between has made its release by then.
  const releasing =
    gh(
      'api',
      `repos/${repo}/actions/workflows/release.yml/runs?status=in_progress&per_page=1`,
      '--jq',
      '.total_count',
    ) !== '0';
  const refs = (prefix) =>
    lines(gh('api', '--paginate', `repos/${repo}/git/matching-refs/${prefix}`, '--jq', '.[].ref'));
  const problems = releaseProblems({
    headRun: run ?? undefined,
    releasing,
    tags: refs('tags/v').map((ref) => ref.replace('refs/tags/', '')),
    releases: lines(
      gh('api', '--paginate', `repos/${repo}/releases?per_page=100`, '--jq', '.[].tag_name'),
    ),
    notes: refs('notes/semantic-release-').map((ref) =>
      ref.replace('refs/notes/semantic-release-', ''),
    ),
  });
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length === 0)
    console.log(
      releasing
        ? 'No finished run on the head failed. A Release run is going: the tags are left to the next watch.'
        : 'Releases are healthy: no finished run on the head failed, and every tag has its release and notes.',
    );
  process.exitCode = problems.length === 0 ? 0 : 1;
}
