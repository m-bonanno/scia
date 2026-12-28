// The extension's side and the engine's derive from the pairing code what travels between them, so
// that the code itself never does (docs/adr/0034). No Zod here: the browser extension bundles this
// file.
export async function extensionTokenOf(code: string): Promise<string> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(code), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: bytes.encode('scia extension token'),
    },
    key,
    256,
  );
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
