import { describe, expect, it } from 'vitest';
import { isCloseChoice, isCloseQuestion, isRowAsked, isUpdateState } from './bridge.ts';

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

describe('isCloseChoice and isCloseQuestion (#740)', () => {
  it('take what the page and main say to each other, and nothing else', () => {
    expect(['minimize', 'tray', 'quit'].every(isCloseChoice)).toBe(true);
    for (const value of ['ask', 'hide', null, undefined]) expect(isCloseChoice(value)).toBe(false);
    expect(isCloseQuestion({ tray: false })).toBe(true);
    for (const value of [null, {}, { tray: 'yes' }, 'tray']) {
      expect(isCloseQuestion(value)).toBe(false);
    }
  });
});

describe('isRowAsked (#57)', () => {
  it('takes the row of a download or of a group, and nothing else', () => {
    expect(isRowAsked({ kind: 'download', id: 'a' })).toBe(true);
    expect(isRowAsked({ kind: 'group', id: 'g' })).toBe(true);
    for (const answer of [null, 'download:a', { kind: 'magnet', id: 'a' }, { kind: 'group' }]) {
      expect(isRowAsked(answer)).toBe(false);
    }
  });
});
