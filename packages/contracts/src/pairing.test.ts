import { describe, expect, it } from 'vitest';
import { extensionTokenOf } from './pairing.ts';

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
