import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// The E2E suite and the installer's smoke test start the real app, whose windows take the screen.
// The owner works on this machine: they run in CI, or by hand when a person says so (#171, #218).
export function mayStartElectron(env) {
  return env.CI === 'true' || env.SCIA_E2E_LOCAL === '1';
}

// Run through a shell (npx is a script on Windows): a filter is a name or a path, quoted.
export function vitestCommand(project, extra) {
  const quoted = extra.map((arg) => {
    if (!/^[\w./-]+$/.test(arg)) throw new Error(`Not a filter vitest is given: ${arg}`);
    return `"${arg}"`;
  });
  return ['npx vitest run --project', project, ...quoted].join(' ');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const project = process.argv[2];
  if (!mayStartElectron(process.env)) {
    console.error(
      `The ${project} project starts Electron, whose windows take the screen: it runs in CI. ` +
        'To run it here, set SCIA_E2E_LOCAL=1 (docs/development/testing.md).',
    );
    process.exitCode = 1;
  } else {
    // SCIA_E2E=1 is what makes vitest.config.ts list the project at all.
    const child = spawn(vitestCommand(project, process.argv.slice(3)), {
      stdio: 'inherit',
      shell: true,
      env: { ...process.env, SCIA_E2E: '1' },
    });
    child.on('close', (code) => {
      process.exitCode = code ?? 1;
    });
  }
}
