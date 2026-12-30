import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import type { TestAuthority } from '@scia/server/testing/self-signed.ts';
import { trustOfYtDlp, type Way, WAYS } from '@scia/server/testing/yt-dlp-trust.ts';
import { expect } from 'vitest';

// How each way says that a certificate is why: any broken run would pass for a refusal otherwise.
const REFUSED: Readonly<Record<Way, RegExp>> = {
  ordinary: /CERTIFICATE_VERIFY_FAILED/,
  browser: /curl: \(60\)/,
};

const fingerprintsOf = (list: string) =>
  (list.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g) ?? []).map(
    (pem) => new X509Certificate(pem).fingerprint256,
  );

// The yt-dlp that ships, on a computer that trusts `authority` (#938, docs/adr/0043): it reads from
// a host the authority signed, refuses what a browser refuses, and keeps the whole of its own list.
export async function expectYtDlpTrust(program: string, authority: TestAuthority): Promise<void> {
  // Read by this Node, which looks where Scia's looks.
  const computer = tls.getCACertificates('system');
  expect(fingerprintsOf(computer.join('\n'))).toContain(fingerprintsOf(authority.cert)[0]);

  const found = await Promise.all(
    WAYS.map(async (way) => ({
      way,
      ...(await trustOfYtDlp({ program, way, computer, authority })),
    })),
  );

  for (const { way, good, expired, otherName, unknown, given, carried, logged } of found) {
    expect({ way, good, logged }).toEqual({ way, good: 'clip', logged: [] });
    expect(expired).toMatch(REFUSED[way]);
    expect(otherName).toMatch(REFUSED[way]);
    expect(unknown).toMatch(REFUSED[way]);
    const own = fingerprintsOf(carried);
    expect(own.length).toBeGreaterThan(50);
    expect(fingerprintsOf(given)).toEqual(expect.arrayContaining(own));
  }
}
