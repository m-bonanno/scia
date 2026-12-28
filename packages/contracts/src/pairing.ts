import type { SessionIntent, SiteId } from './site-sessions.ts';

// The extension's side and the engine's derive from the pairing code what travels between them, so
// that the code itself never does (docs/adr/0034). No Zod here: the browser extension bundles this
// file.
async function derived(code: string, use: string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(code), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes.encode(use) },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Undefined for what is not whole bytes.
function fromHex(hex: string): Uint8Array<ArrayBuffer> | undefined {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) return undefined;
  return Uint8Array.from({ length: hex.length / 2 }, (_, at) =>
    Number.parseInt(hex.slice(at * 2, at * 2 + 2), 16),
  );
}

export async function extensionTokenOf(code: string): Promise<string> {
  return toHex(await derived(code, 'scia extension token'));
}

// What a seal is bound to: opened for anything else, it does not open.
export interface SealedFor {
  readonly site: SiteId;
  readonly intent: SessionIntent;
  readonly number: string;
}

const IV_BYTES = 12;

async function sealingKey(code: string) {
  const key = await derived(code, 'scia session seal');
  return crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function sealing(iv: Uint8Array<ArrayBuffer>, { site, intent, number }: SealedFor) {
  const about = new TextEncoder().encode(JSON.stringify([site, intent, number]));
  return { name: 'AES-GCM', iv, additionalData: about };
}

export async function sealFor(code: string, about: SealedFor, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    sealing(iv, about),
    await sealingKey(code),
    new TextEncoder().encode(text),
  );
  return toHex(iv) + toHex(new Uint8Array(sealed));
}

// Undefined when it was not sealed with this code for this.
export async function openSealed(
  code: string,
  about: SealedFor,
  sealed: string,
): Promise<string | undefined> {
  const bytes = fromHex(sealed);
  if (bytes === undefined) return undefined;
  const key = await sealingKey(code);
  try {
    const opened = await crypto.subtle.decrypt(
      sealing(bytes.slice(0, IV_BYTES), about),
      key,
      bytes.slice(IV_BYTES),
    );
    return new TextDecoder().decode(opened);
  } catch {
    return undefined;
  }
}

// What Scia says it holds, and the number it gives for the next session.
export interface Held {
  readonly sites: readonly SiteId[];
  readonly number: string;
}

async function signingKey(code: string) {
  const key = await derived(code, 'scia held sessions');
  return crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

function signedText(nonce: string, { sites, number }: Held): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify([nonce, sites, number]));
}

export async function signHeld(code: string, nonce: string, held: Held): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await signingKey(code),
    signedText(nonce, held),
  );
  return toHex(new Uint8Array(signature));
}

export async function isSignedHeld(
  code: string,
  nonce: string,
  held: Held,
  signature: string,
): Promise<boolean> {
  const bytes = fromHex(signature);
  if (bytes === undefined) return false;
  return crypto.subtle.verify('HMAC', await signingKey(code), bytes, signedText(nonce, held));
}
