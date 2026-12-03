import { describe, expect, it } from 'vitest';
import { isRuntime, needsRuntime } from './runtime-paths.mjs';

describe('isRuntime', () => {
  it.each(['docs/product/roadmap.md', 'docs/design/main-window.png', 'docs/adr/0008-x.md'])(
    'calls a file under docs/ not runtime: %s',
    (file) => {
      expect(isRuntime(file)).toBe(false);
    },
  );

  it.each(['.claude/agents/tech-lead.md', '.claude/gotchas/tooling.md', '.claude/settings.json'])(
    'calls a file under .claude/ not runtime: %s',
    (file) => {
      expect(isRuntime(file)).toBe(false);
    },
  );

  it.each(['README.md', 'CLAUDE.md', 'CONTRIBUTING.md'])(
    'calls a Markdown file at the root not runtime: %s',
    (file) => {
      expect(isRuntime(file)).toBe(false);
    },
  );

  it.each([
    'apps/desktop/src/main.ts',
    'apps/server/src/app.ts',
    'packages/core/CLAUDE.md',
    'apps/desktop/e2e/scia.ts',
    '.github/workflows/gates.yml',
    '.github/PULL_REQUEST_TEMPLATE.md',
    'scripts/gates.mjs',
    'package.json',
    'package-lock.json',
    'vitest.config.ts',
    'README.txt',
    'docsx/notes.md',
    '.claudex/notes.md',
  ])('calls any other file runtime: %s', (file) => {
    expect(isRuntime(file)).toBe(true);
  });
});

describe('needsRuntime', () => {
  it('is false when every path is docs', () => {
    expect(needsRuntime(['docs/a.md', '.claude/b.md', 'README.md'])).toBe(false);
  });

  it('is true when one path of many is runtime', () => {
    expect(needsRuntime(['docs/a.md', 'apps/renderer/src/App.tsx', 'README.md'])).toBe(true);
  });

  it('is true for no path at all: what cannot be told runs everything', () => {
    expect(needsRuntime([])).toBe(true);
  });
});
