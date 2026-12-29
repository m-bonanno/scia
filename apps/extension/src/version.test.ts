import { describe, expect, it } from 'vitest';
import { manifestVersion } from './version.ts';

describe('manifestVersion', () => {
  it('gives a beta its number, and a stable one above every beta of its version', () => {
    expect(manifestVersion('1.2.0-beta.7')).toEqual({
      version: '1.2.0.7',
      version_name: '1.2.0-beta.7',
    });
    expect(manifestVersion('1.2.0')).toEqual({ version: '1.2.0.65535', version_name: '1.2.0' });
  });

  it('shows what tells a build made by hand, and does not compare it', () => {
    expect(manifestVersion('1.2.0-beta.7+local')).toEqual({
      version: '1.2.0.7',
      version_name: '1.2.0-beta.7+local',
    });
  });

  it.each(['', 'v1.2.0', '1.2', '1.2.0-rc.1', '1.2.0-beta.65535', '1.2.0 '])(
    'refuses %j, which no release is called',
    (version) => {
      expect(() => manifestVersion(version)).toThrow('Not a version of Scia');
    },
  );
});
