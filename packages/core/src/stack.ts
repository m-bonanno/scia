const MOST_PLACES = 8;
const DIGITS = /^\d+$/;

// `server.cjs:12:3` of a whole path that ends so; undefined for what is no place in a file.
function placeIn(path: string): string | undefined {
  const place = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  const [line = '', column = ''] = place.split(':').slice(-2);
  const file = place.slice(0, -`:${line}:${column}`.length);
  const isPlace = DIGITS.test(line) && DIGITS.test(column) && file !== '';
  return isPlace && !file.includes('(') && !file.includes(')') ? place : undefined;
}

// Where an error was thrown, as a log a person pastes in public may say it: by function and place in
// Scia's own file, `read (server.cjs:12:3)` as `read server.cjs:12:3`, with no folder (#361).
export function placesOf(stack: string): string[] {
  return stack
    .split('\n')
    .flatMap((line) => {
      const said = line.trim();
      if (!line.startsWith(' ') || !said.startsWith('at ')) return [];
      const opens = said.endsWith(')') ? said.indexOf(' (') : -1;
      const place = placeIn(opens === -1 ? said.slice(3) : said.slice(opens + 2, -1));
      if (place === undefined) return [];
      return opens === -1 ? [place] : [`${said.slice(3, opens)} ${place}`];
    })
    .slice(0, MOST_PLACES);
}
