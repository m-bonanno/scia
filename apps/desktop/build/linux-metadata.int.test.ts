import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const run = promisify(execFile);
const metainfo = join(import.meta.dirname, 'linux', 'app.scia.desktop.metainfo.xml');

// A software centre that cannot read the metainfo falls back to the package's own fields (#434).
// Linux only, and never skipped there: CI's Ubuntu job installs appstream.
describe.runIf(process.platform === 'linux')('the metainfo the .deb installs', () => {
  it('is valid AppStream', async () => {
    const found = await run('appstreamcli', ['--version']).catch(() => undefined);
    expect(found, 'appstreamcli is missing: install the appstream package').toBeDefined();

    const { stdout } = await run('appstreamcli', ['validate', '--no-net', '--strict', metainfo]);

    expect(stdout).toMatch(/Validation was successful/);
  });
});
