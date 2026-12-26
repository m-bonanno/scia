import { failureCode } from './failure-code.ts';

// An update a quit could not install (#455): its version, and the version Scia was then. The quit
// that failed has hidden the window already; the next start of that same version says it.
export interface NotInstalled {
  readonly version: string;
  readonly from: string;
}

// Main's small file of the profile (json-file.ts). `null` is no record.
export interface RecordStore {
  read(): Promise<unknown>;
  write(value: unknown): Promise<void>;
}

export interface RecordLog {
  info(event: string, data: object): void;
  warn(event: string, data: object): void;
}

// How long a quit waits for the record before it goes on without it: JsonFile tries a rename
// another program refuses for about two seconds (#307).
export const UPDATE_RECORD_LIMIT_MS = 2500;

function isNotInstalled(value: unknown): value is NotInstalled {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.version === 'string' &&
    record.version !== '' &&
    typeof record.from === 'string' &&
    record.from !== ''
  );
}

// Read once, at the start, and cleared: the next start says nothing of it. Said only by the version
// that could not install it — any other has been installed since. Nothing waits on the clearing.
export async function readNotInstalled(
  store: RecordStore,
  running: string,
  log: RecordLog,
): Promise<string | undefined> {
  const clear = () => {
    store.write(null).then(
      () => {
        log.info('update_record_cleared', {});
      },
      (error: unknown) => {
        log.warn('update_record_not_cleared', { code: failureCode(error) });
      },
    );
  };
  let held: unknown;
  try {
    held = await store.read();
  } catch (error) {
    log.warn('update_record_not_read', { code: failureCode(error) });
    // What is not JSON is cleared, or it would be said at every start.
    if (error instanceof SyntaxError) clear();
    return undefined;
  }
  if (held === undefined || held === null) return undefined;
  clear();
  if (!isNotInstalled(held) || held.from !== running) return undefined;
  log.info('update_not_installed_before', { version: held.version });
  return held.version;
}

// Written at the quit whose install failed, before Scia ends or starts again; a write that fails
// or does not land within its bound is given up: quitting never hangs.
export function keepNotInstalled(
  store: RecordStore,
  record: NotInstalled,
  { wait, log }: { wait: (ms: number, run: () => void) => () => void; log: RecordLog },
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    const end = (line: () => void) => {
      if (settled) return;
      settled = true;
      callOff();
      line();
      resolve();
    };
    const callOff = wait(UPDATE_RECORD_LIMIT_MS, () => {
      end(() => {
        log.warn('update_record_not_kept', { version: record.version, code: 'timeout' });
      });
    });
    store.write(record).then(
      () => {
        end(() => {
          log.info('update_record_kept', { ...record });
        });
      },
      (error: unknown) => {
        end(() => {
          log.warn('update_record_not_kept', {
            version: record.version,
            code: failureCode(error),
          });
        });
      },
    );
  });
}

// The start clears the record while a quit soon after may keep one: JsonFile writes beside, under
// one `.tmp`, so its writes go one at a time, each once the one before has ended.
export function oneWriteAtATime(store: RecordStore): RecordStore {
  let last: Promise<unknown> = Promise.resolve();
  return {
    read: () => store.read(),
    write: (value) => {
      const write = last.then(() => store.write(value));
      last = write.catch(() => undefined);
      return write;
    },
  };
}
