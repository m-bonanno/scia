import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const DAYS_KEPT = 7;
// A line of electron-log's, in the computer's own time; what it logs may go on for several lines.
const LINE = /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}\]/gm;

// What a log says of the last days, from the first line that is recent: they are in order.
export function lastDays(log: string, now: Date): string {
  const since = new Date(now);
  since.setDate(since.getDate() - DAYS_KEPT);
  for (const line of log.matchAll(LINE)) {
    if (new Date(line[0].slice(1, -1).replace(' ', 'T')) >= since) return log.slice(line.index);
  }
  return '';
}

export function readLog(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

// At the start, before the first line is written. A file that cannot be changed stays as it is:
// a log is never a reason not to start.
export function dropOldDays(paths: readonly string[], now: Date): void {
  for (const path of paths) {
    try {
      const log = readLog(path);
      const kept = lastDays(log, now);
      if (kept === log) continue;
      if (kept === '') {
        rmSync(path);
        continue;
      }
      const beside = `${path}.new`;
      writeFileSync(beside, kept);
      renameSync(beside, path);
    } catch {
      continue;
    }
  }
}
