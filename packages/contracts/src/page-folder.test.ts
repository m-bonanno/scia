import { describe, expect, it } from 'vitest';
import { addDownloadsSchema } from './index.ts';

describe('the folder of a page, in what the extension sends (#940)', () => {
  const plain = { urls: ['https://a.test/1.jpg'], referrer: 'https://a.test/page' };
  const pageFolder = {
    name: 'A trip to the lake',
    press: 'b3f1c1b0-7d7e-4c52-9d3f-0a4c2a6f8e11',
  };

  it('is a name and the press its links came with', () => {
    expect(addDownloadsSchema.parse({ ...plain, pageFolder })).toEqual({ ...plain, pageFolder });
    expect(addDownloadsSchema.parse(plain)).toEqual(plain);
  });

  it('is refused with a press that is no id', () => {
    const body = { ...plain, pageFolder: { ...pageFolder, press: 'again' } };

    expect(addDownloadsSchema.safeParse(body).success).toBe(false);
  });

  it('is left out by a Scia that does not know it, which takes the links', () => {
    const older = addDownloadsSchema.omit({ pageFolder: true });

    expect(older.parse({ ...plain, pageFolder })).toEqual(plain);
  });
});
