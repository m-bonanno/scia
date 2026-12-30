import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import { DownloadFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { AllDebrid } from './alldebrid.ts';
import { HttpSource } from './http-source.ts';
import { startAllDebridServer } from './testing/alldebrid-server.ts';
import { startRangeServer } from './testing/range-server.ts';
import { recordingLogger } from './testing/scratch.ts';
import { type Served, testAuthority, withUnreadableKey } from './testing/self-signed.ts';
import { trustTheComputer } from './trusted-certificates.ts';

const BODY = Buffer.from('what the file holds');
const A_DAY_MS = 24 * 60 * 60 * 1000;
const fingerprints = (certificates: readonly string[]) =>
  certificates.map((each) => new X509Certificate(each).fingerprint256);
const trusted = () => fingerprints(tls.getCACertificates('default'));

// The list counts for the whole thread, for the connections opened later: each spec puts back the
// one it found.
describe('the certificates the computer trusts (#862)', () => {
  const before = tls.getCACertificates('default');
  let logger: ReturnType<typeof recordingLogger>;

  beforeEach(() => {
    logger = recordingLogger();
  });
  afterEach(() => {
    tls.setDefaultCACertificates(before);
  });

  async function hostOf(served: Served): Promise<string> {
    const host = await startRangeServer({ body: BODY, fileName: 'file.bin', tls: served });
    onTestFinished(() => host.close());
    expect(host.url).toMatch(/^https:/);
    return host.url;
  }
  // Asked through a source of its own: a connection kept alive would hide a change of the list.
  async function probe(url: string) {
    const source = new HttpSource('scia-test');
    try {
      return await source.probe(url, {}, new AbortController().signal);
    } finally {
      source.close();
    }
  }
  const refused = { failure: DownloadFailure.Certificate, retryable: false };

  it('accepts a host signed by an authority that only the computer trusts', async () => {
    const authority = testAuthority();
    const url = await hostOf(authority.signs());
    await expect(probe(url)).rejects.toMatchObject(refused);

    trustTheComputer({ logger, read: () => [authority.cert] });

    await expect(probe(url)).resolves.toMatchObject({
      fileName: 'file.bin',
      totalBytes: BODY.length,
    });
    expect(logger.lines).toEqual([]);
  });

  it('accepts it for what the engine asks with fetch', async () => {
    const authority = testAuthority();
    const url = await hostOf(authority.signs());
    await expect(fetch(url)).rejects.toThrow();

    trustTheComputer({ logger, read: () => [authority.cert] });

    expect(await (await fetch(url)).text()).toBe(BODY.toString());
  });

  it('accepts it for the service', async () => {
    // Made up: no account anywhere has this key.
    const key = 'spec-key-0000000000000000';
    const authority = testAuthority();
    const service = await startAllDebridServer({
      accounts: { [key]: { username: 'ada' } },
      tls: authority.signs(),
    });
    onTestFinished(() => service.close());
    expect(service.api).toMatch(/^https:/);
    const client = new AllDebrid({ api: service.api, userAgent: 'Scia/spec' });
    await expect(client.account(key)).rejects.toThrow();

    trustTheComputer({ logger, read: () => [authority.cert] });

    await expect(client.account(key)).resolves.toMatchObject({ name: 'ada' });
  });

  it.each([
    ['has expired', { until: new Date(Date.now() - A_DAY_MS) }],
    ['is not valid yet', { from: new Date(Date.now() + A_DAY_MS) }],
    ['names another host', { names: ['other.example'] }],
  ])('still refuses a host whose certificate %s', async (_what, leaf) => {
    const authority = testAuthority();
    const url = await hostOf(authority.signs(leaf));

    trustTheComputer({ logger, read: () => [authority.cert] });

    expect(trusted()).toContain(fingerprints([authority.cert])[0]);
    await expect(probe(url)).rejects.toMatchObject(refused);
  });

  it('still refuses a host signed by an authority nobody trusts', async () => {
    const url = await hostOf(testAuthority().signs());

    trustTheComputer({ logger, read: () => [testAuthority().cert] });

    await expect(probe(url)).rejects.toMatchObject(refused);
  });

  it("keeps all of today's list, and answers the computer's", () => {
    const authority = testAuthority();
    const today = trusted();

    expect(trustTheComputer({ logger, read: () => [authority.cert] })).toEqual([authority.cert]);

    expect(trusted()).toEqual(
      expect.arrayContaining([...today, ...fingerprints([authority.cert])]),
    );
    expect(trusted()).toHaveLength(today.length + 1);
  });

  it("leaves out a look-alike of a certificate of today's list, and answers it all the same", async () => {
    const todays = testAuthority();
    const url = await hostOf(todays.signs());
    tls.setDefaultCACertificates([...before, todays.cert]);
    const lookAlike = todays.lookAlike();

    expect(trustTheComputer({ logger, read: () => [lookAlike] })).toEqual([lookAlike]);

    expect(trusted()).not.toContain(fingerprints([lookAlike])[0]);
    await expect(probe(url)).resolves.toMatchObject({ totalBytes: BODY.length });
  });

  it('adds one whose key it cannot read, and the others with it', async () => {
    const authority = testAuthority();
    const url = await hostOf(authority.signs());
    // Two of them: neither is taken for a look-alike of the other.
    const odd = [testAuthority(), testAuthority()].map(({ cert }) => withUnreadableKey(cert));
    expect(() => new X509Certificate(odd[0]!).publicKey).toThrow();

    trustTheComputer({ logger, read: () => [...odd, authority.cert] });

    expect(trusted()).toEqual(expect.arrayContaining(fingerprints(odd)));
    await expect(probe(url)).resolves.toMatchObject({ totalBytes: BODY.length });
  });

  it.each([
    [
      'cannot be read',
      () => {
        throw new Error('No list.');
      },
      'computer_certificates_unread',
    ],
    ['is empty', () => [], 'computer_certificates_empty'],
  ])("keeps today's list where the computer's %s, and logs it", async (_what, read, event) => {
    const todays = testAuthority();
    const url = await hostOf(todays.signs());
    tls.setDefaultCACertificates([...before, todays.cert]);
    const today = trusted();

    expect(trustTheComputer({ logger, read })).toEqual([]);

    expect(trusted().sort()).toEqual(today.sort());
    expect(logger.lines).toHaveLength(1);
    expect(JSON.parse(logger.lines[0]!)).toMatchObject({ level: 'warn', event });
    await expect(probe(url)).resolves.toMatchObject({ totalBytes: BODY.length });
  });
});
