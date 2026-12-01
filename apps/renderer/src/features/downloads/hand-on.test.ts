import { describe, expect, it } from 'vitest';
import { handOnTarget, type PlacedRow } from './hand-on.ts';

const row = (key: string): PlacedRow => ({ key, parent: null });
const file = (key: string, group: string): PlacedRow => ({ key, parent: group });

describe('handOnTarget', () => {
  it('gives the row that slid up into the place of a row that left the middle', () => {
    expect(handOnTarget([row('a'), row('b'), row('c')], [row('a'), row('c')], 'b')).toBe('c');
  });

  it('gives the first row when the first row left', () => {
    expect(handOnTarget([row('a'), row('b')], [row('b')], 'a')).toBe('b');
  });

  it('gives the row before when the last row left', () => {
    expect(handOnTarget([row('a'), row('b'), row('c')], [row('a'), row('b')], 'c')).toBe('b');
  });

  it('says the list emptied when the only row left', () => {
    expect(handOnTarget([row('a')], [], 'a')).toBe('emptied');
  });

  it('gives the row that took the place of the one that left, as a group takes its album row', () => {
    expect(
      handOnTarget([row('x'), row('album'), row('y')], [row('x'), row('group'), row('y')], 'album'),
    ).toBe('group');
  });

  it('counts only the rows of its own level, not the files of an open group before it', () => {
    expect(
      handOnTarget(
        [row('g'), file('f1', 'g'), row('b'), row('c')],
        [row('g'), file('f1', 'g'), row('c')],
        'b',
      ),
    ).toBe('c');
  });

  it('gives the same row when the one that left is drawn again elsewhere', () => {
    expect(handOnTarget([row('a'), row('b')], [row('b'), row('a')], 'a')).toBe('a');
  });

  describe('for a file of an open group', () => {
    const before = [row('g'), file('f1', 'g'), file('f2', 'g'), file('f3', 'g'), row('z')];

    it('gives the next file', () => {
      expect(
        handOnTarget(before, [row('g'), file('f1', 'g'), file('f3', 'g'), row('z')], 'f2'),
      ).toBe('f3');
    });

    it('gives the file before when the last file left', () => {
      expect(
        handOnTarget(before, [row('g'), file('f1', 'g'), file('f2', 'g'), row('z')], 'f3'),
      ).toBe('f2');
    });

    it('gives its group when no file is left', () => {
      expect(handOnTarget([row('g'), file('f1', 'g'), row('z')], [row('g'), row('z')], 'f1')).toBe(
        'g',
      );
    });

    it("follows its group's rule when the group left with it", () => {
      expect(handOnTarget(before, [row('z')], 'f2')).toBe('z');
      expect(handOnTarget([row('a'), ...before], [row('a')], 'f2')).toBe('a');
      expect(handOnTarget(before.slice(0, 4), [], 'f2')).toBe('emptied');
    });
  });
});
