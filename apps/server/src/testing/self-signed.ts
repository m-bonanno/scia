import { generateKeyPairSync, sign } from 'node:crypto';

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

const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OBJECT_ID = 0x06;
const UTF8 = 0x0c;
const UTC_TIME = 0x17;
const SEQUENCE = 0x30;
const SET = 0x31;

// A certificate its own key signed, which no computer trusts, made anew for the spec that asks:
// Node makes the keys and not the certificate, and a private key does not belong in a repository.
export function selfSigned(): { readonly key: string; readonly cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ecdsaWithSha256 = der(SEQUENCE, der(OBJECT_ID, Buffer.from('2a8648ce3d040302', 'hex')));
  const commonName = der(OBJECT_ID, Buffer.from('550403', 'hex'));
  const name = der(
    SEQUENCE,
    der(SET, der(SEQUENCE, commonName, der(UTF8, Buffer.from('127.0.0.1')))),
  );
  const signed = der(
    SEQUENCE,
    der(INTEGER, Buffer.from([1])),
    ecdsaWithSha256,
    name,
    der(
      SEQUENCE,
      der(UTC_TIME, Buffer.from('200101000000Z')),
      der(UTC_TIME, Buffer.from('491231235959Z')),
    ),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const certificate = der(
    SEQUENCE,
    signed,
    ecdsaWithSha256,
    der(BIT_STRING, Buffer.from([0]), sign('sha256', signed, privateKey)),
  );
  const lines = certificate.toString('base64').replace(/.{64}/g, '$&\n');
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
  };
}
