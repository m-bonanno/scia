// `electron` and `koffi` stay external: koffi loads its native build from beside its own files
// (ADR 0020), the one module the packaged app carries.
import { access, cp, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { filesIn, noticesOf } from './scripts/bundled-notices.ts';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron', 'koffi'],
  sourcemap: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'info',
};

const bundles = [
  await build({ ...common, entryPoints: ['src/main.ts'], outfile: 'dist/main.cjs' }),
  await build({ ...common, entryPoints: ['src/preload.cts'], outfile: 'dist/preload.cjs' }),
];
// koffi is outside the bundles, and in the packages all the same.
const bundled = bundles.flatMap(({ metafile }) => filesIn(metafile));
await writeFile(
  'dist/third-party.txt',
  noticesOf([...bundled, fileURLToPath(import.meta.resolve('koffi'))]),
);

// A zero exit code is not proof: without its icon the tray is silently absent, and the window
// wears Electron's. The source is checked, not the copy, which can survive from an earlier build.
for (const icon of ['tray.png', 'icon.ico', 'icon.png']) await access(`assets/${icon}`);
// What main loads by path sits beside main.cjs, so the asar carries it.
await cp('assets', 'dist/assets', { recursive: true });
