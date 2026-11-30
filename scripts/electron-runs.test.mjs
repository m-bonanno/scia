import { describe, expect, it } from 'vitest';
import { mayStartElectron, vitestCommand } from './electron-runs.mjs';

describe('mayStartElectron', () => {
  it('lets CI start the app', () => {
    expect(mayStartElectron({ CI: 'true' })).toBe(true);
  });

  it('lets a person start it by hand, by saying so', () => {
    expect(mayStartElectron({ SCIA_E2E_LOCAL: '1' })).toBe(true);
  });

  it('refuses anywhere else: the owner works on this machine (#171, #218)', () => {
    expect(mayStartElectron({})).toBe(false);
    expect(mayStartElectron({ CI: 'false', SCIA_E2E_LOCAL: '0' })).toBe(false);
  });
});

describe('vitestCommand', () => {
  it('runs the whole project when nothing more is named', () => {
    expect(vitestCommand('smoke', [])).toBe('npx vitest run --project smoke');
  });

  it('passes a filter on, quoted for the shell, so one spec of the project runs', () => {
    expect(vitestCommand('smoke', ['linux-packages'])).toBe(
      'npx vitest run --project smoke "linux-packages"',
    );
  });

  it('refuses a filter the shell would read as more than a word', () => {
    expect(() => vitestCommand('smoke', ['a"; rm -rf ~'])).toThrow(/filter/);
    expect(() => vitestCommand('smoke', ['x"; touch y'])).toThrow(/filter/);
  });
});
