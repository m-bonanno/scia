import { describe, expect, it } from 'vitest';
import { sandboxRefusal } from './sandbox-guard.ts';

describe('sandboxRefusal', () => {
  it('never refuses a run that is not packaged: a development run and the E2E suite start', () => {
    expect(sandboxRefusal({ packaged: false, noSandbox: true, appImage: true })).toBeUndefined();
    expect(sandboxRefusal({ packaged: false, noSandbox: true, appImage: false })).toBeUndefined();
  });

  it('lets a packaged Scia start with its sandbox', () => {
    expect(sandboxRefusal({ packaged: true, noSandbox: false, appImage: true })).toBeUndefined();
    expect(sandboxRefusal({ packaged: true, noSandbox: false, appImage: false })).toBeUndefined();
  });

  it('refuses the AppImage without its sandbox, and points to the .deb', () => {
    const refusal = sandboxRefusal({ packaged: true, noSandbox: true, appImage: true });
    expect(refusal?.title).toBe('Scia cannot start without its sandbox');
    expect(refusal?.body).toContain("Chromium's sandbox");
    expect(refusal?.body).toContain('.deb');
  });

  it('refuses any other package started with --no-sandbox, and says to start it without', () => {
    const refusal = sandboxRefusal({ packaged: true, noSandbox: true, appImage: false });
    expect(refusal?.title).toBe('Scia cannot start without its sandbox');
    expect(refusal?.body).toContain('--no-sandbox');
    expect(refusal?.body).not.toContain('.deb');
  });
});
