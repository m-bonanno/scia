import { ProblemReport, REPORT_PAGE } from '@scia/contracts/bridge';
import { isDownloadId } from './download-location.ts';
import { lastDays } from './log-days.ts';

const MOST_LINES = 200;
// Electron opens no longer address on Windows: 2,081 characters.
const MOST_ADDRESS_CHARS = 2000;
const TO_PASTE = 'The whole report was copied: paste it here, in place of these lines.';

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

function hostOf(address: string): string {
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

export interface ProblemDeps {
  readonly version: string;
  readonly platform: string;
  // The system and its version, as a line of the report says it.
  readonly system: string;
  readonly now: () => Date;
  readonly log: () => string;
  readonly addressOf: (id: string) => Promise<string>;
  readonly copy: (text: string) => Promise<void>;
  readonly open: (url: string) => Promise<void>;
}

async function failureOf(id: string, lines: readonly string[], deps: ProblemDeps) {
  const line = lines.findLast(
    (said) => said.includes('"event":"download_failed"') && said.includes(`"id":"${id}"`),
  );
  const host = hostOf(await deps.addressOf(id).catch(() => ''));
  return [
    `A download${host === '' ? '' : ` from ${host}`} failed:`,
    line ?? 'The log says no more.',
  ];
}

function formAddress(details: string, deps: ProblemDeps): string {
  const url = new URL(REPORT_PAGE);
  url.searchParams.set('version', deps.version);
  url.searchParams.set('where', deps.platform === 'win32' ? 'App (Windows)' : 'App (Linux)');
  let kept = details;
  do {
    url.searchParams.set('log', `${kept}\n\n${TO_PASTE}`);
    kept = kept.slice(0, -50);
  } while (url.href.length > MOST_ADDRESS_CHARS);
  return url.href;
}

// The person asked to report a problem — of a download, or of Scia: the report goes on the
// clipboard, and GitHub's form opens with what an address can hold. Nothing is sent: the person
// reads it there, completes it and sends it with an account of their own.
export async function reportProblem(id: unknown, deps: ProblemDeps): Promise<ProblemReport> {
  if (id !== undefined && !isDownloadId(id)) throw new Error('Not a download id.');
  const lines = lastDays(deps.log(), deps.now()).trimEnd().split('\n');
  const head = [
    `Scia ${deps.version} on ${deps.system}`,
    ...(id === undefined ? [] : await failureOf(id, lines, deps)),
  ].join('\n');
  const report = [head, '', 'The log:', ...lines.slice(-MOST_LINES)].join('\n');
  await deps.copy(cleaned(report));
  try {
    await deps.open(formAddress(cleaned(head), deps));
    return ProblemReport.Opened;
  } catch {
    return ProblemReport.Copied;
  }
}
