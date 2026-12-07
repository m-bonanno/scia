import { describe, expect, it } from 'vitest';
import { MARKER, TITLE, bodyOf, issueStep, listingIssue, main } from './code-scanning-issue.mjs';

const alert = (number, rule, path, line, severity = 'high') => ({
  number,
  html_url: `https://github.com/o/r/security/code-scanning/${number}`,
  rule: { id: rule, security_severity_level: severity, severity: 'warning' },
  most_recent_instance: { location: { path, start_line: line } },
});

const redos = alert(1, 'js/polynomial-redos', 'packages/core/src/hls.ts', 70);
const hash = alert(15, 'js/insufficient-password-hash', 'apps/server/src/app.ts', 81);
const workflow = alert(7, 'actions/untrusted-checkout', '.github/workflows/gates.yml', 12, null);

const scan = 'the scan of 2026-11-30 on `abc1234`';
const step = (alerts, issue) => issueStep({ alerts, issue, owner: 'owner', scan });

describe('issueStep', () => {
  it('opens the issue when develop has alerts and no issue lists them', () => {
    expect(step([hash, redos])).toEqual({
      kind: 'open',
      title: TITLE,
      body: bodyOf([redos, hash]),
      labels: ['bug', 'area:engine', 'status:triage'],
      assignees: ['owner'],
    });
  });

  it('lists the alerts by number, each with its rule, its severity and where it is', () => {
    const body = bodyOf([workflow, hash, redos]);

    expect(body.startsWith(MARKER)).toBe(true);
    expect(body.split('\n').filter((line) => line.startsWith('| ['))).toEqual([
      '| [#1](https://github.com/o/r/security/code-scanning/1) | `js/polynomial-redos` | high | `packages/core/src/hls.ts:70` |',
      '| [#7](https://github.com/o/r/security/code-scanning/7) | `actions/untrusted-checkout` | warning | `.github/workflows/gates.yml:12` |',
      '| [#15](https://github.com/o/r/security/code-scanning/15) | `js/insufficient-password-hash` | high | `apps/server/src/app.ts:81` |',
    ]);
  });

  it('does nothing when develop has no alert and no issue is open', () => {
    expect(step([])).toEqual({ kind: 'none' });
  });

  it('leaves the issue alone while its alerts stay the same, whatever line ends GitHub kept', () => {
    const issue = { number: 400, body: bodyOf([redos, hash]).replaceAll('\n', '\r\n') };

    expect(step([hash, redos], issue)).toEqual({ kind: 'none' });
  });

  it('edits the issue when the alerts change, and says in a comment which came and which went', () => {
    const issue = { number: 400, body: bodyOf([redos, hash]) };

    expect(step([hash, workflow], issue)).toEqual({
      kind: 'edit',
      number: 400,
      body: bodyOf([hash, workflow]),
      labels: ['bug', 'area:engine', 'area:ci'],
      unlabel: [],
      comment: `The alerts changed with ${scan}. New: #7. No longer open: #1.`,
    });
  });

  it('says only what came, or only what went', () => {
    const issue = { number: 400, body: bodyOf([redos]) };

    expect(step([redos, hash], issue)).toMatchObject({
      comment: `The alerts changed with ${scan}. New: #15.`,
    });
    expect(step([redos], { number: 400, body: bodyOf([redos, hash]) })).toMatchObject({
      comment: `The alerts changed with ${scan}. No longer open: #15.`,
    });
  });

  it('rewrites the list without a comment when only where an alert stands has changed', () => {
    const moved = alert(1, 'js/polynomial-redos', 'packages/core/src/hls.ts', 74);

    expect(step([moved, hash], { number: 400, body: bodyOf([redos, hash]) })).toEqual({
      kind: 'edit',
      number: 400,
      body: bodyOf([moved, hash]),
      labels: ['bug', 'area:engine'],
      unlabel: [],
      comment: undefined,
    });
  });

  it('takes off the area label of an area whose alerts have all gone, and no other', () => {
    const issue = {
      number: 400,
      body: bodyOf([hash, workflow]),
      labels: ['bug', 'area:engine', 'area:ci'],
    };

    expect(step([workflow], issue)).toMatchObject({
      labels: ['bug', 'area:ci'],
      unlabel: ['area:engine'],
    });
    expect(step([hash], issue)).toMatchObject({ unlabel: ['area:ci'] });
    expect(step([redos, workflow], issue)).toMatchObject({ unlabel: [] });
  });

  it('leaves alone an area label the issue no longer carries: the owner took it off by hand', () => {
    const issue = { number: 400, body: bodyOf([hash, workflow]), labels: ['bug', 'area:ci'] };

    expect(step([workflow], issue)).toMatchObject({ unlabel: [] });
  });

  it('closes the issue once no alert is left', () => {
    expect(step([], { number: 400, body: bodyOf([redos]) })).toEqual({
      kind: 'close',
      number: 400,
      comment: `No code-scanning alert is open on \`develop\` any more, as of ${scan}.`,
    });
  });
});

describe('listingIssue', () => {
  const bot = { login: 'github-actions[bot]' };

  it('finds the open issue this workflow opened, by its mark', () => {
    const issues = [
      { number: 383, user: { login: 'owner' }, body: `the issue that asked for it: ${MARKER}` },
      { number: 390, user: bot, body: 'another workflow’s issue' },
      { number: 400, user: bot, body: bodyOf([redos]), labels: ['bug', 'area:engine'] },
    ];

    expect(listingIssue(issues)).toEqual({
      number: 400,
      body: bodyOf([redos]),
      labels: ['bug', 'area:engine'],
    });
  });

  it('keeps to the oldest when two were opened, and finds none among no issues', () => {
    const issues = [
      { number: 402, user: bot, body: bodyOf([hash]) },
      { number: 400, user: bot, body: bodyOf([redos]) },
    ];

    expect(listingIssue(issues)).toEqual({ number: 400, body: bodyOf([redos]), labels: [] });
    expect(listingIssue([])).toBeUndefined();
  });
});

describe('main', () => {
  const env = { REPO: 'o/r', OWNER: 'owner' };
  const lines = (items) => items.map((item) => JSON.stringify(item)).join('\n');
  const ours = (number, body, labels = ['bug', 'area:engine', 'area:ci']) => ({
    number,
    body,
    labels,
    user: { login: 'github-actions[bot]' },
  });

  // The workflow's run, with GitHub's API answered here: what it reads, and each write it makes.
  function run({
    alerts = [],
    issues = [],
    analysis = { created_at: '2026-11-30T08:00:00Z', commit_sha: 'abc1234def' },
  }) {
    const reads = [];
    const writes = [];
    const calls = [];
    const gh = (args, input) => {
      if (args.includes('--method')) {
        calls.push(args);
        writes.push({
          method: args[args.indexOf('--method') + 1],
          path: args[3],
          payload: JSON.parse(input),
        });
        return JSON.stringify({ html_url: 'https://github.com/o/r/issues/9' });
      }
      reads.push(args);
      const endpoint = args.find((arg) => arg.startsWith('repos/'));
      if (endpoint.includes('/code-scanning/alerts')) return lines(alerts);
      if (endpoint.includes('/code-scanning/analyses')) return analysis ? lines([analysis]) : '';
      return lines(issues);
    };
    main({ env, gh, log: () => undefined });
    return { reads, writes, calls };
  }

  it("reads develop's open alerts, its last analysis, and the open issues of the workflow's bot alone", () => {
    const { reads } = run({});

    expect(reads[0]).toEqual([
      'api',
      '--paginate',
      'repos/o/r/code-scanning/alerts?ref=refs/heads/develop&state=open&per_page=100',
      '--jq',
      '.[] | tojson',
    ]);
    expect(reads[1].slice(0, 2)).toEqual([
      'api',
      'repos/o/r/code-scanning/analyses?ref=refs/heads/develop&per_page=1',
    ]);
    expect(reads[2].slice(0, 3)).toEqual([
      'api',
      '--paginate',
      'repos/o/r/issues?state=open&per_page=100',
    ]);
    expect(reads[2][4]).toContain(
      'select(.pull_request == null and .user.login == "github-actions[bot]")',
    );
    expect(reads[2][4]).toContain('labels: [.labels[].name]');
  });

  it('opens the issue, labelled and assigned to the owner', () => {
    const { writes, calls } = run({ alerts: [hash] });

    expect(calls).toEqual([['api', '--method', 'POST', 'repos/o/r/issues', '--input', '-']]);
    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'repos/o/r/issues',
        payload: {
          title: TITLE,
          body: bodyOf([hash]),
          labels: ['bug', 'area:engine', 'status:triage'],
          assignees: ['owner'],
        },
      },
    ]);
  });

  it('edits the list, adds the labels it tells, takes off those it no longer tells, and comments', () => {
    const { writes } = run({ alerts: [workflow], issues: [ours(400, bodyOf([hash, workflow]))] });

    expect(writes).toEqual([
      { method: 'PATCH', path: 'repos/o/r/issues/400', payload: { body: bodyOf([workflow]) } },
      {
        method: 'POST',
        path: 'repos/o/r/issues/400/labels',
        payload: { labels: ['bug', 'area:ci'] },
      },
      { method: 'DELETE', path: 'repos/o/r/issues/400/labels/area%3Aengine', payload: {} },
      {
        method: 'POST',
        path: 'repos/o/r/issues/400/comments',
        payload: {
          body: 'The alerts changed with the scan of 2026-11-30 on `abc1234`. No longer open: #15.',
        },
      },
    ]);
  });

  it('closes the issue with a comment once no alert is left, and says the last scan when it has none', () => {
    const { writes } = run({ issues: [ours(400, bodyOf([hash]))], analysis: null });

    expect(writes).toEqual([
      {
        method: 'POST',
        path: 'repos/o/r/issues/400/comments',
        payload: {
          body: 'No code-scanning alert is open on `develop` any more, as of the last scan of `develop`.',
        },
      },
      {
        method: 'PATCH',
        path: 'repos/o/r/issues/400',
        payload: { state: 'closed', state_reason: 'completed' },
      },
    ]);
  });

  it('writes nothing when the list is up to date, or when there is nothing to list', () => {
    expect(run({ alerts: [hash], issues: [ours(400, bodyOf([hash]))] }).writes).toEqual([]);
    expect(run({}).writes).toEqual([]);
  });
});
