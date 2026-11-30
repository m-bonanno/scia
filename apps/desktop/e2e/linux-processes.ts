import { readdir, readFile } from 'node:fs/promises';

export interface LinuxProcess {
  readonly pid: number;
  readonly cmdline: readonly string[];
  // The `Seccomp:` line of /proc/<pid>/status: 2 is a process under a seccomp-bpf filter, which is
  // what Chromium's sandbox puts its renderers under.
  readonly seccomp: number;
}

// A process that ended while it was read is passed over.
async function readOrNone(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

// The parent's pid in /proc/<pid>/stat comes after the command's name, in parentheses, which can
// itself hold spaces and parentheses: it is read after the last one.
function parentOf(stat: string): number | undefined {
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  const parent = Number(fields[1]);
  return Number.isInteger(parent) ? parent : undefined;
}

// Every descendant of `pid`, read from /proc; none on a system without it. The AppImage's runtime forks AppRun, which execs
// Scia: main is a descendant of the process a spec starts, not that process.
export async function processesUnder(pid: number): Promise<LinuxProcess[]> {
  const children = new Map<number, number[]>();
  const entries = await readdir('/proc').catch(() => []);
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const stat = await readOrNone(`/proc/${entry}/stat`);
    const parent = stat === undefined ? undefined : parentOf(stat);
    if (parent === undefined) continue;
    children.set(parent, [...(children.get(parent) ?? []), Number(entry)]);
  }
  const found: LinuxProcess[] = [];
  const toVisit = [...(children.get(pid) ?? [])];
  for (let next = toVisit.shift(); next !== undefined; next = toVisit.shift()) {
    toVisit.push(...(children.get(next) ?? []));
    const cmdline = await readOrNone(`/proc/${String(next)}/cmdline`);
    const status = await readOrNone(`/proc/${String(next)}/status`);
    if (cmdline === undefined || status === undefined) continue;
    found.push({
      pid: next,
      // Chromium's zygote renames each process it forks, a renderer among them, by writing its
      // whole command line over argv[0] as one string with spaces (base/process/
      // set_process_title_linux.cc): its words are split on both.
      cmdline: cmdline.split(/[\0 ]/).filter((arg) => arg !== ''),
      seccomp: Number(/^Seccomp:\s*(\d+)/m.exec(status)?.[1] ?? -1),
    });
  }
  return found;
}

export const isRenderer = (process: LinuxProcess): boolean =>
  process.cmdline.includes('--type=renderer');
