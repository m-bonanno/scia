import { describe, expect, it } from 'vitest';
import {
  extensionTokenOf,
  isSignedHeld,
  openSealed,
  type SealedFor,
  sealFor,
  signHeld,
} from './pairing.ts';
import { SessionIntent, SiteId } from './site-sessions.ts';

const CODE = '0123456789abcdef'.repeat(4);

describe('extensionTokenOf', () => {
  it('is the same on both sides for the same code, and another for another', async () => {
    const token = await extensionTokenOf(CODE);

    expect(await extensionTokenOf(CODE)).toBe(token);
    expect(await extensionTokenOf(CODE.replace('0', '1'))).not.toBe(token);
  });

  it('is HKDF-SHA-256 of the code, for this use alone', async () => {
    // As Node's own `hkdfSync('sha256', CODE, '', 'scia extension token', 32)` says it.
    expect(await extensionTokenOf(CODE)).toBe(
      '07344369e8e04736a0fe18184415cc6b027f5e141295012a477323df285322b4',
    );
  });
});

const about: SealedFor = { site: SiteId.Instagram, intent: SessionIntent.Press, number: 'n-1' };

describe('a sealed session', () => {
  it('is opened by whoever has the code, and holds nothing in the clear', async () => {
    const sealed = await sealFor(CODE, about, 'the cookies');

    expect(sealed).not.toContain('the cookies');
    expect(await openSealed(CODE, about, sealed)).toBe('the cookies');
  });

  it('is never sealed twice the same', async () => {
    expect(await sealFor(CODE, about, 'a')).not.toBe(await sealFor(CODE, about, 'a'));
  });

  it('is not opened with another code, nor for another site, intent or number, nor once changed', async () => {
    const sealed = await sealFor(CODE, about, 'the cookies');
    const last = sealed.endsWith('0') ? '1' : '0';

    expect(await openSealed(`${CODE}0`, about, sealed)).toBeUndefined();
    expect(await openSealed(CODE, { ...about, site: SiteId.X }, sealed)).toBeUndefined();
    expect(
      await openSealed(CODE, { ...about, intent: SessionIntent.Renew }, sealed),
    ).toBeUndefined();
    expect(await openSealed(CODE, { ...about, number: 'n-2' }, sealed)).toBeUndefined();
    expect(await openSealed(CODE, about, sealed.slice(0, -1) + last)).toBeUndefined();
    expect(await openSealed(CODE, about, '')).toBeUndefined();
    expect(await openSealed(CODE, about, 'zz')).toBeUndefined();
  });
});

describe('what Scia says it holds', () => {
  const said = { sites: [SiteId.X], number: 'n-1' };

  it('is known by its signature, for the number the extension chose alone', async () => {
    const signature = await signHeld(CODE, 'nonce', said);

    expect(await isSignedHeld(CODE, 'nonce', said, signature)).toBe(true);
    expect(await isSignedHeld(CODE, 'another', said, signature)).toBe(false);
    expect(await isSignedHeld(`${CODE}0`, 'nonce', said, signature)).toBe(false);
    expect(
      await isSignedHeld(CODE, 'nonce', { ...said, sites: [SiteId.Instagram] }, signature),
    ).toBe(false);
    expect(await isSignedHeld(CODE, 'nonce', { ...said, number: 'n-2' }, signature)).toBe(false);
    expect(await isSignedHeld(CODE, 'nonce', said, '')).toBe(false);
  });
});
