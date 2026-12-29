import { describe, expect, it } from 'vitest';
import { isOfSites, sitesOf } from './kept-sites.ts';

describe('the sites whose downloads stay with the browser (#743)', () => {
  it('reads a name or a whole address, one to a line, each once', () => {
    expect(
      sitesOf('bank.example\n\n  https://www.Mail.example/inbox?x=1 \nbank.example, a.test'),
    ).toEqual(['bank.example', 'mail.example', 'a.test']);
  });

  it('reads the marks of other lists, and any scheme', () => {
    expect(sitesOf('*.bank.example\n.mail.example;a.test ftp://b.test')).toEqual([
      'bank.example',
      'mail.example',
      'a.test',
      'b.test',
    ]);
  });

  it('leaves out what is no site', () => {
    expect(sitesOf('http://  \n<> a*b.test')).toEqual([]);
  });

  it.each([
    ['https://bank.example/a.pdf', true],
    ['https://files.bank.example/a.pdf', true],
    ['https://notbank.example/a.pdf', false],
    ['https://bank.example.evil.test/a.pdf', false],
    [undefined, false],
    ['', false],
  ])('finds %s among them: %s', (address, found) => {
    expect(isOfSites([address], ['bank.example'])).toBe(found);
  });
});
