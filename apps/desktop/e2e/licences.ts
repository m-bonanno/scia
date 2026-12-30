import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';

// A library of each bundle, whose licence its build wrote (scripts/bundled-notices.ts).
const ONE_OF_EACH = { engine: 'hono', shell: 'electron-updater', page: 'react' };

export async function expectLicences(resources: string): Promise<void> {
  for (const [bundle, library] of Object.entries(ONE_OF_EACH)) {
    const notices = await readFile(join(resources, 'third-party', `${bundle}.txt`), 'utf8');
    expect(notices, bundle).toMatch(new RegExp(`^${library} \\d+\\.\\d+\\.\\d+ \\(MIT\\)$`, 'm'));
  }
}
