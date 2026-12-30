import { describe, expect, it } from 'vitest';
import {
  isCloseChoice,
  isCloseQuestion,
  isRowAsked,
  isUpdateCheck,
  isUpdateState,
} from './bridge.ts';

describe('isUpdateState', () => {
  const nothing = { selfUpdating: true, offered: null, notInstalled: null, coming: null };

  it('takes what main answers of the update: a version or null, twice', () => {
    expect(isUpdateState({ ...nothing, offered: '1.0.0' })).toBe(true);
    expect(isUpdateState({ ...nothing, offered: '1.0.1', notInstalled: '1.0.1' })).toBe(true);
    expect(isUpdateState({ ...nothing, notInstalled: '1.0.1' })).toBe(true);
    expect(isUpdateState(nothing)).toBe(true);
    expect(isUpdateState({ ...nothing, selfUpdating: false })).toBe(true);
  });

  it('takes a version on its way, at each of its stages (#916)', () => {
    for (const stage of ['waiting', 'downloading', 'failed']) {
      expect(isUpdateState({ ...nothing, coming: { version: '1.1.0', stage } })).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const answer of [
      null,
      undefined,
      '1.0.0',
      {},
      { offered: '1.0.0' },
      { offered: null, notInstalled: null },
      { ...nothing, offered: '' },
      { ...nothing, notInstalled: 1 },
      { ...nothing, selfUpdating: 'yes' },
      { ...nothing, coming: undefined },
      { ...nothing, coming: '1.1.0' },
      { ...nothing, coming: { version: '', stage: 'waiting' } },
      { ...nothing, coming: { version: '1.1.0', stage: 'ready' } },
      { ...nothing, coming: { stage: 'waiting' } },
      [],
    ]) {
      expect(isUpdateState(answer)).toBe(false);
    }
  });
});

describe('isUpdateCheck (#916)', () => {
  it('takes every answer main gives to a check the person asked for', () => {
    for (const answer of ['up-to-date', 'found', 'failed', 'nothing']) {
      expect(isUpdateCheck(answer)).toBe(true);
    }
  });

  it('refuses anything else', () => {
    for (const answer of ['looking', '', null, undefined, {}, { answer: 'found' }]) {
      expect(isUpdateCheck(answer)).toBe(false);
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
