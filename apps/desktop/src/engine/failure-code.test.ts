import { describe, expect, it } from 'vitest';
import { errorLine, failureCode, uncaughtDetails } from './failure-code.ts';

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

describe('errorLine, of a refusal of the system', () => {
  // Node says a spawn's code after the path, which is taken out up to the end of the line.
  it('keeps the code the path would take with it', () => {
    const refused = Object.assign(new Error('spawn C:\\Users\\ada\\x.exe EACCES'), {
      code: 'EACCES',
    });

    expect(errorLine(refused)).toBe('Error: spawn <path> (EACCES)');
  });

  it('says a code once', () => {
    const refused = Object.assign(new Error("ENOENT: no such file, open '/home/ada/x'"), {
      code: 'ENOENT',
    });

    expect(errorLine(refused)).toBe('Error: ENOENT: no such file, open <path>');
  });
});

describe('uncaughtDetails', () => {
  it('says an error nobody caught and where it was thrown, with no folder of the person’s', () => {
    const error = new Error("EPERM: operation not permitted, open 'C:\\Users\\ada\\theme.json'");
    error.stack = `${String(error)}\n    at read (C:\\Users\\ada\\Scia\\app.asar\\dist\\main.cjs:12:3)`;

    expect(uncaughtDetails(error)).toEqual({
      error: 'Error: EPERM: operation not permitted, open <path>',
      at: ['read main.cjs:12:3'],
    });
  });
});
