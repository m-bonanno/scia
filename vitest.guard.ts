/// <reference types="node" />
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The network guard of every spec but E2E's and the smoke's, whose app is a real one (#847): a spec
// talks to this computer alone, whatever link a fixture holds and whatever a mutant changes.

// Vitest starts each worker with `test.env`, threads and forks alike, and a spec's own processes
// inherit it. `NODE_OPTIONS` loads the guard into every Node process. A program that is not Node
// reads none of it — `gh`, `git`, `curl` — and a mutant can start one (#386): its requests go to a
// proxy at a port of this computer nothing listens on (1, which takes root to open), and git speaks
// to no host at all. Every proxy variable is set, in both cases: Go reads the upper case first,
// curl the lower (and `http_proxy` in no other), so a proxy of the shell that starts the run would
// otherwise choose for one of them. The probe reads them back.
const guard = pathToFileURL(join(import.meta.dirname, 'scripts/testing/net-guard.mjs')).href;
const REFUSING_PROXY = 'http://127.0.0.1:1';
const THIS_COMPUTER = 'localhost,127.0.0.1,::1';
const inBothCases = (variables: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(variables).flatMap(([name, value]) => [
      [name, value],
      [name.toUpperCase(), value],
    ]),
  );
export const guardedEnv = {
  NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${guard}`]
    .filter((option) => option !== undefined && option !== '')
    .join(' '),
  ...inBothCases({
    http_proxy: REFUSING_PROXY,
    https_proxy: REFUSING_PROXY,
    all_proxy: '',
    no_proxy: THIS_COMPUTER,
  }),
  GIT_ALLOW_PROTOCOL: 'file',
  // Node's own list of certificates, whatever the shell that starts the run says: with the
  // computer's added by it, a spec of what the engine adds would pass without the engine (#862).
  NODE_USE_SYSTEM_CA: '0',
  NODE_EXTRA_CA_CERTS: '',
};
