import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Which specs ran and how each ended, for the job's summary, from Vitest's JSON report (#198).
export function quarantineSummary({ testResults }) {
  const ran = testResults
    .flatMap(({ assertionResults }) => assertionResults)
    .filter(({ status }) => status === 'passed' || status === 'failed');
  const count = (status) => ran.filter((spec) => spec.status === status).length;
  return [
    '## Quarantine',
    '',
    ran.length === 0
      ? 'No spec is in quarantine.'
      : `${count('passed')} passed, ${count('failed')} failed`,
    '',
    ...ran.map(({ status, fullName }) => `- ${status}: ${fullName}`),
    '',
  ].join('\n');
}

// The specs in quarantine, `[flaky #N]` in their name, and nothing else (vitest.config.ts, #186). It
// reports: a red run is news for each spec's issue, never a reason to run the gates again.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = mkdtempSync(join(tmpdir(), 'scia-quarantine-'));
  const report = join(folder, 'report.json');
  // Named reporters take the place of those Vitest picks by itself on GitHub.
  const onGitHub = process.env.GITHUB_ACTIONS === 'true' ? '--reporter=github-actions' : '';
  const child = spawn(
    `npx vitest run --project unit --project integration --project feature --reporter=default ${onGitHub} --reporter=json --outputFile.json="${report}"`,
    {
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, SCIA_QUARANTINE: '1' },
    },
  );
  child.on('close', (code) => {
    process.exitCode = code ?? 1;
    const page = process.env.GITHUB_STEP_SUMMARY;
    try {
      if (page) appendFileSync(page, quarantineSummary(JSON.parse(readFileSync(report, 'utf8'))));
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
