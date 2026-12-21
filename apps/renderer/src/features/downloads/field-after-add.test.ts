import { describe, expect, it } from 'vitest';
import { fieldAfterAdd } from './field-after-add.ts';

const A = 'https://example.com/a.zip';
const B = 'https://example.com/b.zip';
const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;

describe('fieldAfterAdd', () => {
  it('gives the answer when the field still holds the text sent', () => {
    expect(fieldAfterAdd(A, A, '')).toBe('');
    expect(fieldAfterAdd(`${A} ${B}`, `${A} ${B}`, B)).toBe(B);
    expect(fieldAfterAdd(A, A, A)).toBe(A);
    expect(fieldAfterAdd(`${B} ${A} `, `${B} ${A} `, A)).toBe(A);
  });

  it('keeps what was typed after a full take, without its leading space', () => {
    expect(fieldAfterAdd(A, `${A} ${B}`, '')).toBe(B);
  });

  it('keeps what was typed after what a partial take left', () => {
    expect(fieldAfterAdd(`${B} ${A}`, `${B} ${A} ${B}`, A)).toBe(`${A} ${B}`);
  });

  it('keeps what was typed after the text sent when nothing was taken', () => {
    expect(fieldAfterAdd(A, `${A} ${B}`, A)).toBe(`${A} ${B}`);
  });

  it('keeps the space the text sent ended with between what was left and what was typed', () => {
    expect(fieldAfterAdd(`${A} `, `${A} ${B}`, '')).toBe(B);
    expect(fieldAfterAdd(`${B} ${A} `, `${B} ${A} ${B}`, A)).toBe(`${A} ${B}`);
  });

  it('keeps text glued after the last link when it leaves the link whole', () => {
    expect(fieldAfterAdd(A, `${A}, ${B}`, '')).toBe(`, ${B}`);
    expect(fieldAfterAdd(A, `${A}<${B}>`, '')).toBe(`<${B}>`);
  });

  it('leaves the field alone when what was typed changes the last link', () => {
    expect(fieldAfterAdd(A, `${A}2`, '')).toBeNull();
    expect(fieldAfterAdd(A, `${A},x`, '')).toBeNull();
  });

  it('leaves the field alone when the text sent was edited', () => {
    expect(fieldAfterAdd(A, A.slice(0, -1), '')).toBeNull();
    expect(fieldAfterAdd(A, `x${A}`, '')).toBeNull();
    expect(fieldAfterAdd(A, `${A.slice(0, 10)}x${A.slice(10)}`, '')).toBeNull();
  });

  it('keeps the same link typed again on purpose', () => {
    expect(fieldAfterAdd(A, `${A} ${A}`, '')).toBe(A);
  });

  it('reads a magnet as it reads a link', () => {
    expect(fieldAfterAdd(MAGNET, `${MAGNET}&tr=x`, '')).toBeNull();
    expect(fieldAfterAdd(MAGNET, `${MAGNET} ${B}`, '')).toBe(B);
  });
});
