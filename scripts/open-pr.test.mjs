import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyFileOf, createArgs, labelsOf, main } from './open-pr.mjs';

describe('labelsOf', () => {
  it("gives the title's type its label, as git-flow.md says", () => {
    const labels = {
      'feat: add a thing': 'enhancement',
      'feat(renderer)!: change a thing': 'enhancement',
      'fix(server): mend a thing': 'bug',
      'hotfix: mend it now': 'bug',
      'docs: say a thing': 'docs',
      'test(engine): hold a thing': 'test',
      'chore: tidy a thing': 'chore',
      'refactor(core): move a thing': 'chore',
      'ci(release): release a thing': 'chore',
      'build: pack a thing': 'chore',
      'perf: speed a thing': 'chore',
      'style: format a thing': 'chore',
      'revert: take a thing back': 'chore',
    };

    for (const [title, label] of Object.entries(labels)) {
      expect(labelsOf({ title, paths: [] }), title).toEqual([label]);
    }
  });

  it('labels the area of each path', () => {
    const areas = {
      'apps/server/src/engine.ts': 'area:engine',
      'packages/core/src/queue.ts': 'area:engine',
      'apps/desktop/src/main.ts': 'area:desktop',
      'apps/desktop/e2e/quit.e2e.test.ts': 'area:desktop',
      'apps/renderer/src/App.tsx': 'area:renderer',
      'apps/extension/src/worker.ts': 'area:extension',
      '.github/workflows/gates.yml': 'area:ci',
      '.husky/pre-push': 'area:ci',
      'scripts/gates.mjs': 'area:ci',
      'docs/development/review-flow.md': 'area:ci',
      '.claude/commands/team-review.md': 'area:ci',
      '.claude/settings.json': 'area:ci',
      '.claude/agents/tech-lead.md': 'area:ci',
      '.releaserc.json': 'area:ci',
      'vitest.config.ts': 'area:ci',
      'package.json': 'area:ci',
      '.gitattributes': 'area:ci',
    };

    for (const [file, label] of Object.entries(areas)) {
      expect(labelsOf({ title: 'chore: x', paths: [file] }), file).toEqual(['chore', label]);
    }
  });

  it('gives no area to what belongs to none: the product, its records, a gotcha, the contracts', () => {
    const paths = [
      'README.md',
      'CONTRIBUTING.md',
      'docs/product/roadmap.md',
      'docs/adr/0008-the-delivery-pipeline.md',
      'docs/design/downloads-dark.png',
      '.claude/gotchas.md',
      'packages/contracts/src/settings.ts',
    ];

    expect(labelsOf({ title: 'docs: x', paths })).toEqual(['docs']);
  });

  it('names each area once, in the order of the list, the type first', () => {
    const paths = [
      'apps/renderer/src/App.tsx',
      'apps/server/src/engine.ts',
      'packages/core/src/queue.ts',
      'apps/renderer/src/Row.tsx',
    ];

    expect(labelsOf({ title: 'feat: x', paths })).toEqual([
      'enhancement',
      'area:engine',
      'area:renderer',
    ]);
  });

  it('adds the labels no path tells, given by hand, once', () => {
    const extra = ['area:integrations', 'accessibility', 'area:engine'];

    expect(labelsOf({ title: 'fix: x', paths: ['apps/server/src/x.ts'], extra })).toEqual([
      'bug',
      'area:engine',
      'area:integrations',
      'accessibility',
    ]);
  });
});

describe('bodyFileOf', () => {
  it('takes the body from .claude/pr-bodies/<branch>.md', () => {
    const root = path.join(path.sep, 'scia');

    expect(bodyFileOf(root, 'chore/373-paperwork-out-of-review')).toBe(
      path.join(root, '.claude', 'pr-bodies', 'chore', '373-paperwork-out-of-review.md'),
    );
  });
});

describe('createArgs', () => {
  it('opens the PR into develop, with its body and labels, assigned to whoever opens it', () => {
    const args = createArgs({
      title: 'chore: take the paperwork out of the review loop',
      bodyFile: '/scia/.claude/pr-bodies/chore/373-x.md',
      labels: ['chore', 'area:ci'],
    });

    expect(args).toEqual([
      'pr',
      'create',
      '--base',
      'develop',
      '--title',
      'chore: take the paperwork out of the review loop',
      '--body-file',
      '/scia/.claude/pr-bodies/chore/373-x.md',
      '--assignee',
      '@me',
      '--label',
      'chore,area:ci',
    ]);
  });
});

describe('main', () => {
  const root = path.join(path.sep, 'scia');
  const bodyFile = path.join(root, '.claude', 'pr-bodies', 'chore', '1-work.md');

  // pr:open with git, gh and the title's check answered here.
  function open(argv, { title = { ok: true, report: '' }, body = true } = {}) {
    const asked = { git: [], gh: [], errors: [] };
    const code = main({
      argv,
      root,
      git: (...args) => {
        asked.git.push(args.join(' '));
        if (args[0] === 'branch') return 'chore/1-work';
        if (args[0] === 'diff') return 'scripts/gates.mjs\ndocs/x.md\n';
        return '';
      },
      gh: (args) => asked.gh.push(args),
      check: () => title,
      exists: (file) => body && file === bodyFile,
      error: (text) => asked.errors.push(text),
    });
    return { code, ...asked };
  }

  it("opens the pull request with the branch's body, the labels its paths tell, and those asked for", () => {
    const { code, gh, git } = open([
      'chore: x',
      '--label',
      'accessibility',
      '--label',
      'area:integrations',
    ]);

    expect(code).toBe(0);
    expect(git).toContain('diff --name-only origin/develop...HEAD');
    expect(gh).toEqual([
      createArgs({
        title: 'chore: x',
        bodyFile,
        labels: ['chore', 'area:ci', 'accessibility', 'area:integrations'],
      }),
    ]);
  });

  it('stops at a title commitlint refuses, before git or gh', () => {
    const { code, gh, git, errors } = open(['Chore: x'], {
      title: { ok: false, report: '[type-case]' },
    });

    expect(code).toBe(1);
    expect(errors).toEqual(['[type-case]']);
    expect(git).toEqual([]);
    expect(gh).toEqual([]);
  });

  it('refuses a branch whose body is not written, and opens nothing', () => {
    const { code, gh, errors } = open(['chore: x'], { body: false });

    expect(code).toBe(1);
    expect(errors[0]).toBe(`No body at ${bodyFile}: write it from the template first.`);
    expect(gh).toEqual([]);
  });

  it('refuses a call with no title, or with two', () => {
    for (const argv of [[], ['chore: x', 'chore: y']]) {
      const { code, gh, errors } = open(argv);

      expect(code, argv.join()).toBe(1);
      expect(errors[0]).toMatch(/^Usage: npm run pr:open/);
      expect(gh).toEqual([]);
    }
  });
});
