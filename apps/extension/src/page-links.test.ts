// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { LINKED_MOST, linkedFiles, linksHere, type PageLink } from './page-links.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the links of a page (#767)', () => {
  const page = `
    <a href="https://a.test/1.jpg">1.jpg</a>
    <a href="https://a.test/1.jpg"><img src="https://a.test/1s.jpg"><img src="https://a.test/x.gif"></a>
    <a name="top">No link</a>
    <map><area href="https://a.test/2.jpg"></map>
    <svg><a href="https://a.test/drawn.jpg"></a></svg>
    <img src="https://a.test/alone.jpg">`;
  const found = [
    { link: 'https://a.test/1.jpg', pictures: [] },
    { link: 'https://a.test/1.jpg', pictures: ['https://a.test/1s.jpg', 'https://a.test/x.gif'] },
    { link: 'https://a.test/2.jpg', pictures: [] },
  ];

  it('are read in the order of the page, each with the pictures inside it', () => {
    document.body.innerHTML = page;

    expect(linksHere()).toEqual(found);
  });

  it('are whole addresses, however the page writes them', () => {
    document.body.innerHTML = '<a href="//b.test/1.jpg"><img src="//b.test/1s.jpg"></a>';

    const [read] = linksHere();
    expect(read?.link).toMatch(/^https?:\/\/b\.test\/1\.jpg$/);
    expect(read?.pictures[0]).toMatch(/^https?:\/\/b\.test\/1s\.jpg$/);
  });

  it('are read by a function that stands by itself, as the browser sends its text to the page', () => {
    document.body.innerHTML = page;

    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- what the browser does with it
    const alone = new Function(`return (${linksHere.toString()})()`) as typeof linksHere;
    expect(alone()).toEqual(found);
  });
});

describe('the files a page links to (#767)', () => {
  const link = (address: string, ...pictures: string[]): PageLink => ({ link: address, pictures });
  const listed = (...links: PageLink[]) => linkedFiles(links, []).files;
  const urls = (...addresses: string[]) =>
    listed(...addresses.map((address) => link(address))).map(({ url }) => url);

  it.each([
    ['https://a.test/photo.jpg', 'image'],
    ['https://a.test/photo.jpg?w=2000#a', 'image'],
    ['https://a.test/clip.WEBM', 'video'],
    ['http://a.test/song.mp3', 'audio'],
    ['https://a.test/cam/2026-12-30T12:30:45.jpg', 'image'],
    ['https://a.test/films/Dune%3A%20Part%20Two.mkv', 'video'],
    ['https://a.test/films/Dune:_Part_Two.mkv', 'video'],
  ])('are those whose address says so: %s', (address, kind) => {
    expect(listed(link(address))).toEqual([expect.objectContaining({ url: address, kind })]);
  });

  it.each([
    'https://a.test/',
    'https://a.test/page.html',
    'https://a.test/all.zip',
    'https://a.test/view.php?f=photo.jpg',
    'data:image/png;base64,AAAA',
    'mailto:photo.jpg',
    'http://[bad/x.jpg',
  ])('are no other address: %s', (address) => {
    expect(listed(link(address))).toEqual([]);
  });

  it.each([
    'File:Cranes.jpg',
    'Datei:Kraniche.jpg',
    '%D0%A4%D0%B0%D0%B9%D0%BB:%D0%9A%D1%80%D0%B0%D0%BD.jpg',
    'File%3AA.jpg',
  ])("are not a wiki's page about a file: %s", (name) => {
    expect(urls(`https://a.test/wiki/${name}`)).toEqual([]);
  });

  it('are read as written where their escapes are no text', () => {
    expect(urls('https://a.test/100%25%E0.jpg')).toEqual(['https://a.test/100%25%E0.jpg']);
  });

  it('are each given once, the place in the page aside, and another query is another file', () => {
    expect(
      urls(
        'https://a.test/1.jpg#a',
        'https://a.test/1.jpg',
        'https://a.test/1.jpg?w=400',
        'https://a.test/1.jpg?w=2000',
      ),
    ).toEqual([
      'https://a.test/1.jpg#a',
      'https://a.test/1.jpg?w=400',
      'https://a.test/1.jpg?w=2000',
    ]);
  });

  it('leave out those the page has loaded', () => {
    const links = [link('https://a.test/v.mp4#t=30'), link('https://a.test/1.jpg')];

    expect(linkedFiles(links, ['https://a.test/v.mp4']).files.map(({ url }) => url)).toEqual([
      'https://a.test/1.jpg',
    ]);
  });

  it('have the small picture of the first link to them that has one', () => {
    const file = 'https://a.test/1.jpg';
    const small = 'https://a.test/1s.jpg';
    const picture = (...links: PageLink[]) => listed(...links)[0]?.picture;

    expect(picture(link(file), link(file, small), link(file, 'https://a.test/b.jpg'))).toBe(small);
    // One not loaded yet, written in the page.
    expect(picture(link(file, 'data:image/gif;base64,R0', '', small))).toBe(small);
    // The file itself is not asked for as a picture.
    expect(picture(link(file, `${file}#x`))).toBeUndefined();
    expect(picture(link(file))).toBeUndefined();
  });

  it('are the first of the page, up to a limit, and it says when there are more', () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, at) => link(`https://a.test/${String(at)}.jpg`));

    expect(linkedFiles(many(LINKED_MOST), [])).toMatchObject({ more: false });
    const over = linkedFiles(
      [...many(LINKED_MOST + 1), link('https://a.test/0.jpg', 'https://a.test/0s.jpg')],
      [],
    );
    expect(over.more).toBe(true);
    expect(over.files).toHaveLength(LINKED_MOST);
    expect(over.files.at(-1)?.url).toBe(`https://a.test/${String(LINKED_MOST - 1)}.jpg`);
    // Read to its end for the pictures of those taken.
    expect(over.files[0]?.picture).toBe('https://a.test/0s.jpg');
  });
});
