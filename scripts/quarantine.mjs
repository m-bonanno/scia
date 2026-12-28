import { spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Which specs ran and how each ended, for the job's summary, from Vitest's JSON report (#198).
export function quarantineSummary({ testResults }) {
  const lines = testResults.flatMap(({ name, status, message, assertionResults }) => {
    const ran = assertionResults.filter((spec) => ['passed', 'failed'].includes(spec.status));
    // A file that did not load, or whose hook failed, is red with no spec of its own that is.
    const broken = status === 'failed' && !ran.some((spec) => spec.status === 'failed');
    return [
      ...ran.map((spec) => `- ${spec.status}: ${spec.fullName}`),
      ...(broken ? [`- failed: ${basename(name)}, outside its specs. ${message}`.trim()] : []),
    ];
  });
  const count = (status) => lines.filter((line) => line.startsWith(`- ${status}:`)).length;
  const counts = `${count('passed')} passed, ${count('failed')} failed`;
  return [
    '## Quarantine',
    '',
    lines.length === 0 ? 'No spec is in quarantine.' : counts,
    '',
    ...lines,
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
    } catch {
      appendFileSync(page, `## Quarantine\n\nVitest left no report to read (exit ${code}).\n`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}
