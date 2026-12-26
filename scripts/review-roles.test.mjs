import { describe, expect, it } from 'vitest';
import { main, messageOf, packedOf, reviewOf } from './review-roles.mjs';

const file = (path, lines = 1) => ({ path, additions: lines, deletions: 0 });
const rolesOf = (review) => review.roles.map(({ role }) => role);

describe('reviewOf', () => {
  it('makes heavy, at any size, download and state code, the desktop, the manifest, the release config, what the installer packs and the workflows', () => {
    const heavy = {
      'apps/server/src/download-task.ts': 'code of the engine, the domain or the contracts',
      'apps/server/src/state-store.ts': 'code of the engine, the domain or the contracts',
      'packages/core/src/segments.ts': 'code of the engine, the domain or the contracts',
      'packages/contracts/src/settings.ts': 'code of the engine, the domain or the contracts',
      'apps/desktop/src/main.ts': "the desktop's main or preload",
      'apps/desktop/src/preload.cts': "the desktop's main or preload",
      'apps/extension/static/manifest.json': "the extension's manifest",
      '.releaserc.json': 'the release config',
      'apps/desktop/electron-builder.yml': 'the release config',
      'apps/desktop/build/installer.nsh': 'the release config',
      'apps/desktop/package.json': 'what the installer packs',
      'apps/desktop/scripts/fetch-tools.ts': 'what the installer packs',
      '.github/workflows/gates.yml': 'a workflow',
    };

    for (const [path, what] of Object.entries(heavy)) {
      for (const title of ['fix: x', 'chore: x', 'ci: x']) {
        expect(reviewOf({ title, files: [file(path)] }), `${title} ${path}`).toMatchObject({
          tier: 'heavy',
          why: `${path} is ${what}`,
        });
      }
    }
  });

  it('gives a heavy PR every role its areas name, whatever its size', () => {
    const review = reviewOf({ title: 'fix: x', files: [file('apps/server/src/download-task.ts')] });

    expect(review.roles).toEqual([
      { role: 'tech-lead', why: 'always' },
      { role: 'backend-engineer', why: 'apps/server/src/download-task.ts' },
    ]);
    expect(review.callIn).toEqual([]);
  });

  it('makes light, the tech lead alone, a PR of docs, .claude/ and specs only, whatever its type', () => {
    const light = [
      'docs/development/review-flow.md',
      'docs/adr/0008-the-delivery-pipeline.md',
      'docs/design/downloads-dark.png',
      'docs/product/decisions.md',
      'CONTRIBUTING.md',
      'apps/renderer/CLAUDE.md',
      '.claude/agents/tech-lead.md',
      '.claude/commands/team-review.md',
      '.claude/settings.json',
      'apps/server/src/download-task.int.test.ts',
      'apps/renderer/src/app/app.test.tsx',
      'scripts/gates.test.mjs',
      'apps/desktop/e2e/quit.e2e.test.ts',
      'apps/desktop/e2e/scia.ts',
      'apps/server/src/testing/bunkr-server.ts',
      'scripts/testing/net-guard.mjs',
    ];

    for (const title of ['fix: x', 'test: x', 'docs: x']) {
      const review = reviewOf({ title, files: light.map((path) => file(path, 400)) });

      expect(review.tier, title).toBe('light');
      expect(rolesOf(review), title).toEqual(['tech-lead']);
      expect(review.callIn, title).toEqual([]);
    }
  });

  it('makes light a chore or a ci that touches no runtime path, and only those types', () => {
    const tooling = ['scripts/gates.mjs', 'eslint.config.js', 'package.json', '.husky/pre-push'];

    for (const title of ['chore: x', 'chore(scripts): x', 'ci: x', 'ci(release): x']) {
      const review = reviewOf({ title, files: tooling.map((path) => file(path, 300)) });

      expect(review.tier, title).toBe('light');
      expect(rolesOf(review), title).toEqual(['tech-lead']);
    }
    for (const title of ['fix: x', 'refactor: x', 'perf: x']) {
      expect(reviewOf({ title, files: tooling.map((path) => file(path)) }).tier, title).toBe(
        'standard',
      );
    }
  });

  it('reads a spec or a doc under apps/ as no runtime path for a chore of the tooling', () => {
    const files = [
      'scripts/gates.mjs',
      'apps/renderer/src/app/app.test.tsx',
      'apps/renderer/CLAUDE.md',
    ];

    expect(reviewOf({ title: 'chore: x', files: files.map((path) => file(path)) }).tier).toBe(
      'light',
    );
  });

  it('keeps a chore that touches a runtime path, or the lockfile, out of the light tier', () => {
    const runtime = [
      'apps/renderer/src/app/app.tsx',
      'apps/extension/src/popup.ts',
      'apps/renderer/package.json',
      'apps/desktop/scripts/captures/gif.ts',
      'package-lock.json',
    ];

    for (const path of runtime) {
      const files = [file(path), file('scripts/gates.mjs'), file('docs/x.md')];

      expect(reviewOf({ title: 'chore: x', files }).tier, path).toBe('standard');
      expect(reviewOf({ title: 'fix: x', files }).tier, path).toBe('standard');
    }
  });

  it('reads a title with no type as neither a chore nor a feat', () => {
    const review = reviewOf({ title: '', files: [file('scripts/gates.mjs')] });

    expect(review.tier).toBe('standard');
    expect(rolesOf(review)).toEqual(['tech-lead']);
  });

  it('leaves a standard PR of 20 lines or fewer to the tech lead, who may call its areas in', () => {
    const review = reviewOf({
      title: 'fix: x',
      files: [file('apps/renderer/src/app/app.tsx', 20)],
    });

    expect(review.tier).toBe('standard');
    expect(review.lines).toBe(20);
    expect(rolesOf(review)).toEqual(['tech-lead']);
    expect(review.callIn).toEqual([
      { role: 'frontend-engineer', why: 'apps/renderer/src/app/app.tsx' },
      { role: 'product-designer', why: 'apps/renderer/src/app/app.tsx' },
    ]);
  });

  it('gives a standard PR of more than 20 lines every role its areas name', () => {
    const files = [
      file('apps/extension/static/popup.html', 15),
      file('apps/extension/src/popup.ts', 6),
    ];
    const review = reviewOf({ title: 'fix: x', files });

    expect(review.lines).toBe(21);
    expect(review.roles).toEqual([
      { role: 'tech-lead', why: 'always' },
      { role: 'frontend-engineer', why: 'apps/extension/static/popup.html' },
      { role: 'product-designer', why: 'apps/extension/static/popup.html' },
    ]);
    expect(review.callIn).toEqual([]);
  });

  it('counts the lines of every file outside docs, .claude/ and specs, its deletions too', () => {
    const files = [
      { path: 'apps/renderer/src/app/app.tsx', additions: 4, deletions: 6 },
      { path: 'scripts/gates.mjs', additions: 10, deletions: 0 },
      file('apps/renderer/src/app/app.test.tsx', 500),
      file('scripts/gates.test.mjs', 500),
      file('docs/development/testing.md', 500),
      file('.claude/agents/tech-lead.md', 500),
    ];

    expect(reviewOf({ title: 'fix: x', files }).lines).toBe(20);
  });

  it('weighs the path a renamed file leaves as well as the one it takes', () => {
    const files = [
      { path: 'docs/notes.md', previous: 'apps/desktop/src/tray.ts', additions: 3, deletions: 2 },
    ];

    expect(reviewOf({ title: 'chore: x', files })).toMatchObject({
      tier: 'heavy',
      lines: 5,
      roles: [
        { role: 'tech-lead', why: 'always' },
        { role: 'backend-engineer', why: 'apps/desktop/src/tray.ts' },
      ],
    });
  });

  it('makes a release into main heavy, its product manager included', () => {
    const review = reviewOf({ title: 'release: v1.0.0', base: 'main', files: [file('docs/x.md')] });

    expect(review).toMatchObject({ tier: 'heavy', why: 'a release into main' });
    expect(review.roles).toContainEqual({ role: 'product-manager', why: 'a release into main' });
  });

  it('calls the product manager to a feat, a breaking change, the roadmap, the vision, the integrations or the README, in every tier', () => {
    const cases = [
      ['feat: x', 'apps/server/src/download-task.ts', 'a feat'],
      ['feat(renderer)!: x', 'apps/renderer/src/app/app.tsx', 'a feat'],
      ['feat: x', 'docs/development/review-flow.md', 'a feat'],
      ['fix!: x', 'apps/renderer/src/app/app.tsx', 'a breaking change'],
      ['refactor(core)!: x', 'packages/core/src/queue.ts', 'a breaking change'],
      ['chore!: x', 'scripts/gates.mjs', 'a breaking change'],
      ['docs: x', 'docs/product/roadmap.md', 'docs/product/roadmap.md'],
      ['docs: x', 'docs/product/vision.md', 'docs/product/vision.md'],
      ['docs: x', 'docs/product/integrations.md', 'docs/product/integrations.md'],
      ['docs: x', 'README.md', 'README.md'],
    ];

    for (const [title, path, why] of cases) {
      const review = reviewOf({ title, files: [file(path)] });

      expect(review.roles, `${title} ${path}`).toContainEqual({ role: 'product-manager', why });
    }
  });

  it('keeps the tier of a breaking change, which only calls the product manager', () => {
    const review = reviewOf({ title: 'ci(release)!: x', files: [file('scripts/gates.mjs', 300)] });

    expect(review).toMatchObject({ tier: 'light', why: 'a ci that touches no runtime path' });
    expect(rolesOf(review)).toEqual(['tech-lead', 'product-manager']);
  });

  it('leaves the product manager out of a fix, of the evidence, the decisions and every CLAUDE.md, and of a !: past the type', () => {
    const paths = [
      'docs/product/decisions.md',
      'docs/product/evidence.md',
      'CLAUDE.md',
      'apps/server/CLAUDE.md',
      'apps/server/src/app.ts',
    ];

    for (const title of ['fix: x', 'fix: say "wait!: not yet" in the notice']) {
      expect(rolesOf(reviewOf({ title, files: paths.map((path) => file(path)) })), title).toEqual([
        'tech-lead',
        'backend-engineer',
      ]);
    }
  });

  it('calls the product manager to a principle of the root CLAUDE.md only when the session adds it', () => {
    const files = [file('CLAUDE.md', 3)];

    expect(rolesOf(reviewOf({ title: 'docs: x', files }))).toEqual(['tech-lead']);
    expect(reviewOf({ title: 'docs: x', files, add: ['product-manager'] }).roles).toEqual([
      { role: 'tech-lead', why: 'always' },
      { role: 'product-manager', why: 'added by hand' },
    ]);
  });

  it('adds a role the paths cannot tell, once, in the order of the team', () => {
    const review = reviewOf({
      title: 'fix: x',
      files: [file('apps/desktop/src/tray.ts')],
      add: ['product-manager', 'product-designer', 'backend-engineer'],
    });

    expect(review.roles).toEqual([
      { role: 'tech-lead', why: 'always' },
      { role: 'backend-engineer', why: 'apps/desktop/src/tray.ts' },
      { role: 'product-designer', why: 'added by hand' },
      { role: 'product-manager', why: 'added by hand' },
    ]);
  });

  it('calls in no role the session already added', () => {
    const review = reviewOf({
      title: 'fix: x',
      files: [file('apps/renderer/src/app/app.tsx')],
      add: ['frontend-engineer'],
    });

    expect(rolesOf(review)).toEqual(['tech-lead', 'frontend-engineer']);
    expect(review.callIn).toEqual([
      { role: 'product-designer', why: 'apps/renderer/src/app/app.tsx' },
    ]);
  });

  it('refuses a role the team does not have', () => {
    expect(() =>
      reviewOf({ title: 'fix: x', files: [file('README.md')], add: ['designer', 'qa'] }),
    ).toThrow(
      'No role designer, qa. The roles: tech-lead, backend-engineer, frontend-engineer, product-designer, product-manager.',
    );
  });
});

describe('messageOf', () => {
  it('names the tier, its reason and each role with its own', () => {
    const review = reviewOf({ title: 'feat: x', files: [file('apps/desktop/src/main.ts')] });

    expect(messageOf(review)).toBe(
      [
        "heavy: apps/desktop/src/main.ts is the desktop's main or preload.",
        '- tech-lead: always',
        '- backend-engineer: apps/desktop/src/main.ts',
        '- product-manager: a feat',
      ].join('\n'),
    );
  });

  it('says that a standard PR of a few lines is the tech lead alone, and whom it may call in', () => {
    const review = reviewOf({ title: 'fix: x', files: [file('apps/renderer/src/app/app.tsx', 3)] });

    expect(messageOf(review)).toBe(
      [
        "standard: 3 lines outside docs, .claude/ and specs, 20 or fewer: the tech lead's alone.",
        '- tech-lead: always',
        'May be called in: frontend-engineer (apps/renderer/src/app/app.tsx), product-designer (apps/renderer/src/app/app.tsx).',
      ].join('\n'),
    );
  });

  it('says why a light PR is light', () => {
    expect(messageOf(reviewOf({ title: 'docs: x', files: [file('docs/x.md')] }))).toBe(
      'light: docs, .claude/ and specs only.\n- tech-lead: always',
    );
    expect(messageOf(reviewOf({ title: 'ci: x', files: [file('scripts/gates.mjs')] }))).toBe(
      'light: a ci that touches no runtime path.\n- tech-lead: always',
    );
  });
});

const lock = (packages) => ({
  lockfileVersion: 3,
  packages: { '': { name: 'scia' }, ...packages },
});

describe('packedOf', () => {
  it('names a package the lockfile moves that the installer packs', () => {
    const base = lock({ 'node_modules/ws': { version: '8.18.0' } });
    const head = lock({ 'node_modules/ws': { version: '8.18.1' } });

    expect(packedOf(base, head)).toEqual(['ws']);
  });

  it('names a packed package added or taken away, nested ones by their own name', () => {
    const base = lock({ 'node_modules/gone': { version: '1.0.0' } });
    const head = lock({ 'node_modules/a/node_modules/@scope/new': { version: '2.0.0' } });

    expect(packedOf(base, head)).toEqual(['@scope/new', 'gone']);
  });

  it('leaves out a package only the tools use, and the workspaces themselves', () => {
    const base = lock({
      'node_modules/vitest': { version: '4.0.0', dev: true },
      'node_modules/fsevents': { version: '2.3.2', dev: true, optional: true },
      'apps/desktop': { version: '0.0.0' },
    });
    const head = lock({
      'node_modules/vitest': { version: '4.0.1', dev: true },
      'node_modules/fsevents': { version: '2.3.3', dev: true, optional: true },
      'apps/desktop': { version: '0.0.1' },
    });

    expect(packedOf(base, head)).toEqual([]);
  });

  it('names a package marked devOptional, which a production install keeps', () => {
    const base = lock({ 'node_modules/csstype': { version: '3.1.2', devOptional: true } });
    const head = lock({ 'node_modules/csstype': { version: '3.1.3', devOptional: true } });

    expect(packedOf(base, head)).toEqual(['csstype']);
  });

  it('names a package whose entry changed beside its version, its integrity', () => {
    const base = lock({ 'node_modules/ws': { version: '8.0.0', integrity: 'sha512-a' } });
    const head = lock({ 'node_modules/ws': { version: '8.0.0', integrity: 'sha512-b' } });

    expect(packedOf(base, head)).toEqual(['ws']);
    expect(packedOf(base, base)).toEqual([]);
  });

  it('names a package that leaves the tools for what is packed', () => {
    const base = lock({ 'node_modules/ms': { version: '2.1.3', dev: true } });
    const head = lock({ 'node_modules/ms': { version: '2.1.3' } });

    expect(packedOf(base, head)).toEqual(['ms']);
  });
});

describe('reviewOf, the lockfile', () => {
  it('makes heavy a lockfile that moves what the installer packs, whatever the title', () => {
    for (const title of ['fix: x', 'chore: x', 'ci: x', 'chore(deps): x']) {
      const review = reviewOf({ title, files: [file('package-lock.json', 4)], packed: ['ws'] });

      expect(review, title).toMatchObject({
        tier: 'heavy',
        why: 'package-lock.json moves ws, which the installer packs',
      });
      expect(review.roles.map(({ role }) => role)).toEqual(['tech-lead', 'backend-engineer']);
    }
  });

  it('names the first five packages a bump moves, and counts the rest', () => {
    const packed = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const review = reviewOf({ title: 'chore: x', files: [file('package-lock.json', 4)], packed });

    expect(review.why).toBe(
      'package-lock.json moves a, b, c, d, e and 2 more, which the installer packs',
    );
    expect(
      reviewOf({
        title: 'chore: x',
        files: [file('package-lock.json', 4)],
        packed: packed.slice(0, 5),
      }).why,
    ).toBe('package-lock.json moves a, b, c, d, e, which the installer packs');
  });

  it('leaves standard a lockfile that moves only the tools', () => {
    const review = reviewOf({
      title: 'chore: x',
      files: [file('package-lock.json', 4)],
      packed: [],
    });

    expect(review.tier).toBe('standard');
  });
});

describe('main', () => {
  const PR = {
    number: 42,
    title: 'chore: x',
    baseRefName: 'develop',
    baseRefOid: 'base0000',
    headRefOid: 'head1111',
  };
  const lock = (packages) => JSON.stringify({ packages });
  const BEFORE = lock({ 'node_modules/ws': { version: '8.0.0' } });
  const AFTER = lock({ 'node_modules/ws': { version: '8.1.0' } });
  const ENVELOPE = JSON.stringify({ name: 'package-lock.json', encoding: 'base64', content: '' });
  // GitHub's names for a file's fields, mapped to the ones reviewOf reads.
  const FILES_JQ = '.[] | {path: .filename, previous: .previous_filename, additions, deletions}';

  // gh as the PR's page, its files one JSON line each, and the lockfile at a ref, answers them.
  function ghOf({ files, failing } = {}) {
    const asked = [];
    const gh = (...args) => {
      asked.push(args);
      if (failing) throw new Error(failing);
      if (args[0] === 'pr') return JSON.stringify(PR);
      if (args.at(-1) === '.merge_base_commit.sha') return 'merge2222';
      const path = args.find((arg) => arg.startsWith('repos/'));
      if (path.endsWith('/pulls/42/files')) {
        if (args.at(-1) !== FILES_JQ) throw new Error(`the files read with ${args.at(-1)}`);
        return files.map((entry) => JSON.stringify(entry)).join('\n');
      }
      // Without the raw media type, GitHub answers the contents API's envelope, not the file.
      const raw = args.includes('Accept: application/vnd.github.raw');
      if (path.endsWith('?ref=merge2222')) return raw ? BEFORE : ENVELOPE;
      if (path.endsWith('?ref=head1111')) return raw ? AFTER : ENVELOPE;
      throw new Error(`gh was not expected to be asked ${args.join(' ')}`);
    };
    return { gh, asked };
  }

  function run(argv, gh) {
    const out = [];
    const errors = [];
    const code = main({
      argv,
      gh,
      log: (line) => out.push(line),
      error: (line) => errors.push(line),
    });
    return { code, out, errors };
  }

  const lockfile = { path: 'package-lock.json', additions: 4, deletions: 4 };

  it('reads the pull request it is given, and every page of its files', () => {
    const { gh, asked } = ghOf({ files: [{ path: 'docs/a.md', additions: 1, deletions: 0 }] });

    const { code, out } = run(['42', '--add', 'product-manager'], gh);

    expect(code).toBe(0);
    expect(asked[0]).toEqual([
      'pr',
      'view',
      '42',
      '--json',
      'number,title,baseRefName,baseRefOid,headRefOid',
    ]);
    expect(asked[1].slice(0, 3)).toEqual([
      'api',
      '--paginate',
      'repos/{owner}/{repo}/pulls/42/files',
    ]);
    expect(out).toEqual([
      'light: docs, .claude/ and specs only.\n- tech-lead: always\n- product-manager: added by hand',
    ]);
  });

  it('reads the lockfile at the merge base and at the head, not at the base branch tip', () => {
    const { gh, asked } = ghOf({ files: [lockfile] });

    const { out } = run([], gh);

    expect(asked.map((args) => args.find((arg) => arg.startsWith('repos/')))).toEqual([
      undefined,
      'repos/{owner}/{repo}/pulls/42/files',
      'repos/{owner}/{repo}/compare/base0000...head1111',
      'repos/{owner}/{repo}/contents/package-lock.json?ref=merge2222',
      'repos/{owner}/{repo}/contents/package-lock.json?ref=head1111',
    ]);
    expect(out[0]).toMatch(/^heavy: package-lock.json moves ws, which the installer packs\./);
  });

  it('reads no lockfile when the pull request does not change it', () => {
    const { gh, asked } = ghOf({ files: [{ path: 'scripts/a.mjs', additions: 1, deletions: 0 }] });

    run([], gh);

    expect(asked).toHaveLength(2);
  });

  it("says what failed, and exits 1, when gh fails or a role is no one's", () => {
    expect(run([], ghOf({ failing: 'no pull request found' }).gh)).toEqual({
      code: 1,
      out: [],
      errors: ['no pull request found'],
    });
    const { code, errors } = run(['--add', 'designer'], ghOf({ files: [] }).gh);
    expect(code).toBe(1);
    expect(errors[0]).toMatch(/^No role designer\./);
  });
});
