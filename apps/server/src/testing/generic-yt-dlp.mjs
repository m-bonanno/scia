import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Stands between Scia's reader and the real yt-dlp: Scia has it leave out its reader of any page,
// and no host of this computer is a site it knows. It runs the real program with the arguments, the
// environment and the folder it was given, and that one reader asked for besides. In `note` it
// leaves a copy of the certificates it was given and the name of the run's folder.
const [program, note, way, ...args] = process.argv.slice(2);

const GENERIC = ['--use-extractors', 'generic'];
const WAYS = {
  ordinary: GENERIC,
  // As the browser whose connection yt-dlp imitates, by another library with a list of its own.
  browser: [...GENERIC, '--extractor-args', 'generic:impersonate=chrome'],
};

if (existsSync('certificates.pem')) copyFileSync('certificates.pem', join(note, 'given.pem'));
writeFileSync(join(note, 'folder'), process.cwd());

const link = args.lastIndexOf('--');
const child = spawn(program, [...args.slice(0, link), ...WAYS[way], ...args.slice(link)], {
  stdio: 'inherit',
  windowsHide: true,
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
