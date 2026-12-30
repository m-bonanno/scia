import { ProblemReport, REPORT_PAGE } from '@scia/contracts/bridge';
import { cleaned, hostOf } from './cleaned.ts';
import { isDownloadId } from './download-location.ts';
import { lastDays } from './log-days.ts';

const MOST_LINES = 200;
// Electron opens no longer address on Windows: 2,081 characters.
const MOST_ADDRESS_CHARS = 2000;
const TO_PASTE = 'The whole report was copied: paste it here, in place of these lines.';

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
