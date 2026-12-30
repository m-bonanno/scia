import { describe, expect, it } from 'vitest';
import { errorLine, failureCode } from './failure-code.ts';

describe('failureCode', () => {
  it('says the system’s code of a refusal, never its message, which names the profile’s path', () => {
    const refused = Object.assign(
      new Error(
        "EPERM: operation not permitted, rename 'C:\\Users\\ada\\AppData\\Roaming\\Scia\\theme.json.tmp' -> 'C:\\Users\\ada\\AppData\\Roaming\\Scia\\theme.json'",
      ),
      { code: 'EPERM', syscall: 'rename' },
    );

    expect(failureCode(refused)).toBe('EPERM');
  });

  it('says the kind of an error that has no code', () => {
    expect(failureCode(new TypeError('cannot write C:\\Users\\ada'))).toBe('TypeError');
  });

  it('says nothing more of something thrown that is no error', () => {
    expect(failureCode('C:\\Users\\ada')).toBe('unknown');
  });
});

describe('errorLine', () => {
  it('says what an error says, but for the path of a file and the account in it (#829)', () => {
    expect(
      errorLine(new Error("Failed to load image from path 'C:\\Users\\ada\\Scia\\tray.png'")),
    ).toBe('Error: Failed to load image from path <path>');
  });

  it('says its first line alone', () => {
    expect(errorLine(new Error('404\nHeaders: {"set-cookie":"a=1"}'))).toBe('Error: 404');
  });

  it('says something thrown that is no error', () => {
    expect(errorLine('gone')).toBe('gone');
  });
});
