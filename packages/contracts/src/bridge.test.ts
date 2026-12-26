import { describe, expect, it } from 'vitest';
import { isUpdateState } from './bridge.ts';

describe('isUpdateState', () => {
  it('takes what main answers of the update: a version or null, twice', () => {
    expect(isUpdateState({ offered: '1.0.0', notInstalled: null })).toBe(true);
    expect(isUpdateState({ offered: '1.0.1', notInstalled: '1.0.1' })).toBe(true);
    expect(isUpdateState({ offered: null, notInstalled: '1.0.1' })).toBe(true);
    expect(isUpdateState({ offered: null, notInstalled: null })).toBe(true);
  });

  it('refuses anything else', () => {
    for (const answer of [
      null,
      undefined,
      '1.0.0',
      {},
      { offered: '1.0.0' },
      { offered: '', notInstalled: null },
      { offered: null, notInstalled: 1 },
      [],
    ]) {
      expect(isUpdateState(answer)).toBe(false);
    }
  });
});
