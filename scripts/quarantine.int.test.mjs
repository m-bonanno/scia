import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { quarantineSummary } from './quarantine.mjs';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

let folder;
beforeEach(() => {
  folder = mkdtempSync(at('node_modules/.quarantine-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// Vitest itself, over specs of its own, with the pattern each project of vitest.config.ts carries.
function reportOf(project, quarantine) {
  writeFileSync(
    join(folder, 'vitest.config.mjs'),
    `import config from ${JSON.stringify(pathToFileURL(at('vitest.config.ts')).href)};
const { testNamePattern } = config.test.projects.find((each) => each.test?.name === '${project}').test;
export default { root: ${JSON.stringify(folder)}, test: { testNamePattern, include: ['*.test.mjs'] } };
`,
  );
  writeFileSync(
    join(folder, 'some.test.mjs'),
    `import { describe, it } from 'vitest';
it('holds', () => {});
it('wavers [flaky #12]', () => {});
it('names a flaky #12 with no tag', () => {});
describe('a group [flaky #13]', () => { it('is covered', () => { throw new Error('red'); }); });
`,
  );
  const report = join(folder, 'report.json');
  const env = { ...process.env, SCIA_QUARANTINE: quarantine ? '1' : '' };
  spawnSync(
    process.execPath,
    [
      at('node_modules/vitest/vitest.mjs'),
      'run',
      '--config',
      join(folder, 'vitest.config.mjs'),
      '--reporter=json',
      `--outputFile=${report}`,
    ],
    { cwd: folder, env },
  );
  return JSON.parse(readFileSync(report, 'utf8'));
}
const ranOf = ({ testResults }) =>
  testResults
    .flatMap(({ assertionResults }) => assertionResults)
    .filter(({ status }) => status !== 'skipped' && status !== 'pending')
    .map(({ fullName }) => fullName);

it.each(['unit', 'integration', 'feature'])(
  'leaves the specs in quarantine out of the gates, and runs them alone when asked (%s)',
  (project) => {
    expect(ranOf(reportOf(project, false))).toEqual(['holds', 'names a flaky #12 with no tag']);

    const quarantined = reportOf(project, true);
    expect(ranOf(quarantined)).toEqual(['wavers [flaky #12]', 'a group [flaky #13] is covered']);
    expect(quarantineSummary(quarantined)).toContain(
      '1 passed, 1 failed\n\n- passed: wavers [flaky #12]\n- failed: a group [flaky #13] is covered\n',
    );
  },
);

it('says that a file broke outside its specs', () => {
  const broken = { name: '/repo/a.test.mjs', status: 'failed', message: 'It did not load.' };

  expect(quarantineSummary({ testResults: [{ ...broken, assertionResults: [] }] })).toContain(
    '0 passed, 1 failed\n\n- failed: a.test.mjs, outside its specs. It did not load.\n',
  );
  const hook = [{ status: 'skipped', fullName: 'wavers [flaky #1]' }];
  expect(quarantineSummary({ testResults: [{ ...broken, assertionResults: hook }] })).toContain(
    '0 passed, 1 failed',
  );
});

it('says when no spec is in quarantine', () => {
  expect(quarantineSummary({ testResults: [] })).toContain('No spec is in quarantine.');
});
