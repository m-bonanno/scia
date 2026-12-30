import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';
import { isIP } from 'node:net';

// One element of DER: its kind, its length, what it holds.
function der(kind: number, ...parts: readonly Uint8Array[]): Buffer {
  const held = Buffer.concat(parts);
  const length =
    held.length < 0x80
      ? [held.length]
      : held.length < 0x100
        ? [0x81, held.length]
        : [0x82, held.length >> 8, held.length & 0xff];
  return Buffer.concat([Buffer.from([kind, ...length]), held]);
}

const BOOLEAN = 0x01;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OCTET_STRING = 0x04;
const OBJECT_ID = 0x06;
const UTF8 = 0x0c;
const UTC_TIME = 0x17;
const SEQUENCE = 0x30;
const SET = 0x31;
// What a field of its own kind is marked with, by its number.
const HELD = 0xa0;
const PLAIN = 0x80;

const id = (hex: string) => der(OBJECT_ID, Buffer.from(hex, 'hex'));
const ECDSA_WITH_SHA256 = der(SEQUENCE, id('2a8648ce3d040302'));
const YES = der(BOOLEAN, Buffer.from([0xff]));

const nameOf = (text: string) =>
  der(SEQUENCE, der(SET, der(SEQUENCE, id('550403'), der(UTF8, Buffer.from(text)))));
// Before 2050: a later date is written another way.
const timeOf = (date: Date) =>
  der(UTC_TIME, Buffer.from(`${date.toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));
const publicOf = (key: KeyObject) => key.export({ type: 'spki', format: 'der' });
const keyIdOf = (key: KeyObject) => createHash('sha1').update(publicOf(key)).digest();
const extension = (oid: string, value: Buffer, critical = false) =>
  der(SEQUENCE, id(oid), ...(critical ? [YES] : []), der(OCTET_STRING, value));

interface Certificate {
  readonly subject: Buffer;
  readonly issuer: Buffer;
  readonly publicKey: KeyObject;
  readonly signedWith: KeyObject;
  readonly from?: Date;
  readonly until?: Date;
  readonly extensions?: readonly Buffer[];
}

function certificateOf(of: Certificate): string {
  const { extensions = [] } = of;
  const signed = der(
    SEQUENCE,
    ...(extensions.length === 0 ? [] : [der(HELD, der(INTEGER, Buffer.from([2])))]),
    // Its first bit is off, or the number would be a negative one.
    der(INTEGER, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ECDSA_WITH_SHA256,
    of.issuer,
    der(
      SEQUENCE,
      timeOf(of.from ?? new Date('2020-01-01T00:00:00Z')),
      timeOf(of.until ?? new Date('2049-12-31T23:59:59Z')),
    ),
    of.subject,
    publicOf(of.publicKey),
    ...(extensions.length === 0 ? [] : [der(HELD | 3, der(SEQUENCE, ...extensions))]),
  );
  const certificate = der(
    SEQUENCE,
    signed,
    ECDSA_WITH_SHA256,
    der(BIT_STRING, Buffer.from([0]), sign('sha256', signed, of.signedWith)),
  );
  return pemOf(certificate);
}

function pemOf(certificate: Buffer): string {
  const lines = certificate.toString('base64').replace(/.{64}(?!$)/g, '$&\n');
  return `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`;
}

const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pemOfKey = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();

export interface Served {
  readonly key: string;
  readonly cert: string;
}

// A certificate its own key signed, which no computer trusts, made anew for the spec that asks:
// Node makes the keys and not the certificate, and a private key does not belong in a repository.
export function selfSigned(): Served {
  const { privateKey, publicKey } = keyPair();
  const name = nameOf('127.0.0.1');
  return {
    key: pemOfKey(privateKey),
    cert: certificateOf({ subject: name, issuer: name, publicKey, signedWith: privateKey }),
  };
}

export interface TestAuthority {
  readonly cert: string;
  // What a host is served with, signed by this authority: for this computer, and valid today, but
  // for what the spec says.
  signs(leaf?: {
    readonly from?: Date;
    readonly until?: Date;
    readonly names?: readonly string[];
  }): Served;
  // Its certificate with the same name and key, signed by an authority nobody knows.
  lookAlike(): string;
}

// An authority of its own, as an antivirus or a company's network installs on a computer. Its name
// is of this call alone, so that no two are taken for each other.
export function testAuthority(): TestAuthority {
  const { privateKey, publicKey } = keyPair();
  const called = nameOf(`Scia test root ${randomBytes(6).toString('hex')}`);
  const ofAnAuthority = [
    extension('551d13', der(SEQUENCE, YES), true),
    // Signs certificates and lists of them.
    extension('551d0f', der(BIT_STRING, Buffer.from([1, 0x06])), true),
    extension('551d0e', der(OCTET_STRING, keyIdOf(publicKey))),
  ];
  const certSignedBy = (issuer: Buffer, signedWith: KeyObject) =>
    certificateOf({ subject: called, issuer, publicKey, signedWith, extensions: ofAnAuthority });

  return {
    cert: certSignedBy(called, privateKey),
    lookAlike: () => certSignedBy(nameOf('Nobody'), keyPair().privateKey),
    signs: ({ from, until, names = ['127.0.0.1', 'localhost'] } = {}) => {
      const own = keyPair();
      const alternatives = names.map((name) =>
        isIP(name) === 4
          ? der(PLAIN | 7, Buffer.from(name.split('.').map(Number)))
          : der(PLAIN | 2, Buffer.from(name)),
      );
      return {
        key: pemOfKey(own.privateKey),
        cert: certificateOf({
          subject: nameOf(names[0] ?? 'nobody'),
          issuer: called,
          publicKey: own.publicKey,
          signedWith: privateKey,
          ...(from === undefined ? {} : { from }),
          ...(until === undefined ? {} : { until }),
          extensions: [
            extension('551d13', der(SEQUENCE), true),
            extension('551d11', der(SEQUENCE, ...alternatives)),
            // A server's.
            extension('551d25', der(SEQUENCE, id('2b06010505070301'))),
            extension('551d23', der(SEQUENCE, der(PLAIN, keyIdOf(publicKey)))),
          ],
        }),
      };
    },
  };
}

// The certificate with a kind of key that no program knows, as some computers hold.
export function withUnreadableKey(cert: string): string {
  const bytes = Buffer.from(cert.replace(/-----[^-]+-----|\s/g, ''), 'base64');
  const kind = bytes.indexOf(Buffer.from('2a8648ce3d0201', 'hex'));
  bytes[kind + 6] = 0x09;
  return pemOf(bytes);
}
