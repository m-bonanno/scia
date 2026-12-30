const LINK = /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s<>"'`\\]+/gi;
const MAGNET = /\bmagnet:\?[^\s<>"'`]+/gi;
const SITE_OF_AN_ACCOUNT = /("site":)"[^"]*"/g;
const MAIL = /[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]+/g;
const COMPUTER =
  /(?<![\w:.])(?=[0-9a-f:]*::)[0-9a-f:.]{3,}|\b(?!127\.)\d{1,3}(?:\.\d{1,3}){3}\b|\b(?:[0-9a-f]{1,4}:){4,}[0-9a-f:]+/gi;
// A hash, a key: never the name of an event, nor an id of Scia's, which has hyphens.
const KEY = /\b(?=[a-z]*\d)[a-z0-9]{24,}\b/gi;
// Where a whole path begins: a disk of Windows, a shared folder, the root — but the engine's own
// API. A name may hold spaces, brackets and apostrophes, so a path is taken up to a double quote or
// the end of the line; one between single quotes, up to the quote that closes it.
const START = String.raw`(?:(?<![a-z0-9])[a-z]:[\\/]|\\\\+[^\\\s]|(?<![\w<>/.])/(?!api/|/)[^\s"'])`;
const PATH = new RegExp(`'${START}[^"\`\\n]*?'(?=\\s*(?:[,;:)}\\]"]|$))|${START}[^"\`\\n]*`, 'gim');

export function hostOf(address: string): string {
  return URL.canParse(address) ? new URL(address).hostname : '';
}

// What a person may paste in public, of what the log says. A name in a site's own words may stay:
// the person reads the report before sending it (docs/adr/0036).
export function cleaned(text: string): string {
  return text
    .replace(MAGNET, '<magnet>')
    .replace(LINK, (link) => `<link ${hostOf(link)}>`.replace(' >', '>'))
    .replace(SITE_OF_AN_ACCOUNT, '$1"<site>"')
    .replace(PATH, (path) => {
      const own = path.indexOf('app.asar');
      return own === -1 ? '<path>' : `<app>${path.slice(own + 'app.asar'.length)}`;
    })
    .replace(MAIL, '<mail>')
    .replace(COMPUTER, '<ip>')
    .replace(KEY, '<hidden>');
}
