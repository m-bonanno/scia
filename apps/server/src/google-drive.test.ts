import { describe, expect, it } from 'vitest';
import { driveAddressOf } from './google-drive.ts';

const ID = '1aB_cD-eF2gH3iJ4kL5mN6oP7qR8sT9u';
const FILE = `https://drive.usercontent.google.com/download?id=${ID}&export=download&confirm=t`;

describe('driveAddressOf', () => {
  it.each([
    `https://drive.google.com/file/d/${ID}/view?usp=sharing`,
    `https://drive.google.com/file/d/${ID}`,
    `https://drive.google.com/file/u/0/d/${ID}/edit`,
    `https://drive.google.com/open?id=${ID}`,
    `https://drive.google.com/uc?export=download&id=${ID}`,
    `https://drive.google.com/u/1/uc?id=${ID}`,
    `https://docs.google.com/uc?export=download&id=${ID}`,
    `https://drive.google.com/a/example.com/file/d/${ID}/view`,
    `https://drive.usercontent.google.com/download?id=${ID}&authuser=0`,
  ])('gives the address of the file of %s', (url) => {
    expect(driveAddressOf(url)).toBe(FILE);
  });

  it('keeps the key an old file is shared with', () => {
    expect(
      driveAddressOf(`https://drive.google.com/file/d/${ID}/view?resourcekey=0-a_B&usp=sharing`),
    ).toBe(`${FILE}&resourcekey=0-a_B`);
  });

  it.each([
    `https://drive.google.com/drive/folders/${ID}`,
    `https://docs.google.com/document/d/${ID}/edit`,
    `https://drive.google.com.evil.test/file/d/${ID}/view`,
    `https://example.com/?u=https://drive.google.com/file/d/${ID}/view`,
    'https://drive.google.com/open?id=../x',
    `https://docs.google.com/open?id=${ID}`,
    'https://drive.google.com/uc',
    'not a link',
  ])('is nothing for %s', (url) => {
    expect(driveAddressOf(url)).toBeUndefined();
  });
});
