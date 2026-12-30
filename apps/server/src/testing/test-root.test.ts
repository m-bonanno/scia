import { describe, expect, it } from 'vitest';
import { installTestRoot } from './test-root.ts';

// Never with the real `run`: a refusal that broke would install a certificate on the computer that
// runs the spec.
function noting() {
  const ran: string[] = [];
  const run = (program: string, args: readonly string[]) => {
    ran.push([program, ...args].join(' '));
    return Promise.resolve();
  };
  return { ran, run };
}

describe('installTestRoot', () => {
  it.each([
    ['outside CI', {}, 'win32', /CI runner only/],
    ['where CI is not "true"', { CI: '1' }, 'linux', /CI runner only/],
    [
      'with a list given to Node',
      { CI: 'true', NODE_USE_SYSTEM_CA: '1' },
      'win32',
      /NODE_USE_SYSTEM_CA/,
    ],
    [
      'with a file given to Node',
      { CI: 'true', NODE_EXTRA_CA_CERTS: '' },
      'win32',
      /NODE_EXTRA_CA_CERTS/,
    ],
    ['with a file given to OpenSSL', { CI: 'true', SSL_CERT_FILE: 'x' }, 'linux', /SSL_CERT_FILE/],
    ['with a folder given to OpenSSL', { CI: 'true', SSL_CERT_DIR: 'x' }, 'linux', /SSL_CERT_DIR/],
    ['on a system it knows no way for', { CI: 'true' }, 'darwin', /darwin/],
  ] as const)('refuses and runs nothing %s', async (_where, env, platform, why) => {
    const { ran, run } = noting();

    await expect(installTestRoot({ env, platform, run })).rejects.toThrow(why);

    expect(ran).toEqual([]);
  });

  it("writes in the machine's list on Windows, never the person's, and takes out the same one", async () => {
    const { ran, run } = noting();

    const root = await installTestRoot({ env: { CI: 'true' }, platform: 'win32', run });
    await root.remove();

    expect(ran).toEqual([
      expect.stringMatching(/^certutil -addstore -f Root .+root\.crt$/),
      expect.stringMatching(/^certutil -delstore Root [0-9A-F]{40}$/),
    ]);
  });

  it("adds one file to the system's own on Linux, and takes out the same one", async () => {
    const { ran, run } = noting();

    const root = await installTestRoot({ env: { CI: 'true' }, platform: 'linux', run });
    await root.remove();

    const kept = ran[0]?.split(' ').at(-1);
    expect(kept).toMatch(/^\/usr\/local\/share\/ca-certificates\/scia-[0-9A-F]{40}\.crt$/);
    expect(ran.slice(1)).toEqual([
      'sudo update-ca-certificates',
      `sudo rm -f ${kept!}`,
      'sudo update-ca-certificates --fresh',
    ]);
  });
});
