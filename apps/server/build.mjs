// One self-contained CommonJS file: the packaged app ships no engine node_modules.
import { writeFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { filesIn, noticesOf } from '../desktop/scripts/bundled-notices.ts';

const { metafile } = await build({
  entryPoints: ['src/entry.ts'],
  outfile: 'dist/server.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: true,
  legalComments: 'none',
  metafile: true,
  logLevel: 'info',
});
await writeFile('dist/third-party.txt', noticesOf(filesIn(metafile)));
