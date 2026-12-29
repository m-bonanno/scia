// The unpacked extension: one bundle per page of the manifest, beside the static files.
import { cp, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { manifestVersion } from './src/version.ts';
import manifest from './static/manifest.json' with { type: 'json' };

// A release passes its own in; any other build stays 0.0.0.
const { SCIA_VERSION } = process.env;

await build({
  entryPoints: ['src/background.ts', 'src/popup.ts', 'src/options.ts', 'src/post-under-pointer.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'chrome120',
  sourcemap: true,
  logLevel: 'info',
});
await cp('static', 'dist', { recursive: true });
if (SCIA_VERSION) {
  const versioned = { ...manifest, ...manifestVersion(SCIA_VERSION) };
  await writeFile('dist/manifest.json', `${JSON.stringify(versioned, null, 2)}\n`);
}
// The app's icons, drawn from the mark (`npm run icons -w @scia/desktop`): one drawing for both.
for (const icon of Object.values(manifest.icons))
  await cp(`../desktop/build/${icon}`, `dist/${icon}`);
