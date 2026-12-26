import { describe, expect, it } from 'vitest';
import {
  keepNotInstalled,
  oneWriteAtATime,
  readNotInstalled,
  type RecordStore,
  UPDATE_RECORD_LIMIT_MS,
} from './update-record.ts';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function storeOf(held: unknown, options: { read?: () => Promise<unknown> } = {}) {
  const writes: unknown[] = [];
  let writing: (value: unknown) => Promise<void> = async (value) => {
    writes.push(value);
  };
  const store: RecordStore = {
    read: options.read ?? (async () => held),
    write: (value) => writing(value),
  };
  return {
    store,
    writes,
    writeWith: (write: (value: unknown) => Promise<void>) => {
      writing = write;
    },
  };
}

function logOf() {
  const lines: { level: string; event: string; data: object }[] = [];
  return {
    lines,
    log: {
      info: (event: string, data: object) => lines.push({ level: 'info', event, data }),
      warn: (event: string, data: object) => lines.push({ level: 'warn', event, data }),
    },
  };
}

describe('readNotInstalled', () => {
  it('answers the version a quit of this same version could not install, and clears the record', async () => {
    const { store, writes } = storeOf({ version: '1.1.0', from: '1.0.0' });
    const { log, lines } = logOf();

    expect(await readNotInstalled(store, '1.0.0', log)).toBe('1.1.0');
    await settle();
    expect(writes).toEqual([null]);
    expect(lines).toContainEqual({
      level: 'info',
      event: 'update_not_installed_before',
      data: { version: '1.1.0' },
    });
  });

  // Installed since, by hand or by a later quit, or another Scia's: nothing to say.
  it('answers nothing for a record made by another version, and clears it', async () => {
    const { store, writes } = storeOf({ version: '1.1.0', from: '0.9.0' });

    expect(await readNotInstalled(store, '1.1.0', logOf().log)).toBeUndefined();
    await settle();
    expect(writes).toEqual([null]);
  });

  it('answers nothing, and clears, what is not a record', async () => {
    for (const held of [
      { version: '1.1.0' },
      'x',
      { version: 1, from: '1.0.0' },
      [],
      { version: '', from: '1.0.0' },
      { version: '1.1.0', from: '' },
    ]) {
      const { store, writes } = storeOf(held);
      expect(await readNotInstalled(store, '1.0.0', logOf().log)).toBeUndefined();
      await settle();
      expect(writes).toEqual([null]);
    }
  });

  it('writes nothing when there is no record', async () => {
    for (const held of [undefined, null]) {
      const { store, writes } = storeOf(held);
      expect(await readNotInstalled(store, '1.0.0', logOf().log)).toBeUndefined();
      await settle();
      expect(writes).toEqual([]);
    }
  });

  it('answers nothing, and says so, when the record cannot be read', async () => {
    const { store, writes } = storeOf(undefined, {
      read: () => Promise.reject(Object.assign(new Error('/home/x'), { code: 'EACCES' })),
    });
    const { log, lines } = logOf();

    expect(await readNotInstalled(store, '1.0.0', log)).toBeUndefined();
    expect(writes).toEqual([]);
    expect(lines).toEqual([
      { level: 'warn', event: 'update_record_not_read', data: { code: 'EACCES' } },
    ]);
  });

  // A file another program wrote, or a write cut in half: said once, never at every start.
  it('clears a record that is not one at all', async () => {
    const { store, writes } = storeOf(undefined, {
      read: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
    });
    const { log, lines } = logOf();

    expect(await readNotInstalled(store, '1.0.0', log)).toBeUndefined();
    await settle();
    expect(writes).toEqual([null]);
    expect(lines).toContainEqual({
      level: 'warn',
      event: 'update_record_not_read',
      data: { code: 'SyntaxError' },
    });
  });

  // A start never waits on the clearing write: another program may hold the file a while.
  it('answers before the record is cleared, and says when it could not be', async () => {
    const { store, writeWith } = storeOf({ version: '1.1.0', from: '1.0.0' });
    const { log, lines } = logOf();
    let refuse: (error: Error) => void = () => undefined;
    writeWith(
      () =>
        new Promise<void>((_resolve, reject) => {
          refuse = reject;
        }),
    );

    expect(await readNotInstalled(store, '1.0.0', log)).toBe('1.1.0');
    refuse(Object.assign(new Error('/home/x'), { code: 'EPERM' }));
    await settle();
    expect(lines).toContainEqual({
      level: 'warn',
      event: 'update_record_not_cleared',
      data: { code: 'EPERM' },
    });
  });
});

describe('keepNotInstalled', () => {
  const record = { version: '1.1.0', from: '1.0.0' };

  function waiting() {
    const timers: { ms: number; run: () => void; calledOff: boolean }[] = [];
    return {
      timers,
      wait: (ms: number, run: () => void) => {
        const timer = { ms, run, calledOff: false };
        timers.push(timer);
        return () => {
          timer.calledOff = true;
        };
      },
    };
  }

  it('resolves once the record is written', async () => {
    const { store, writes } = storeOf(undefined);
    const { log, lines } = logOf();
    const { wait, timers } = waiting();

    await keepNotInstalled(store, record, { wait, log });

    expect(writes).toEqual([record]);
    expect(lines).toContainEqual({ level: 'info', event: 'update_record_kept', data: record });
    expect(timers[0]?.calledOff).toBe(true);
  });

  it('resolves, and says so, when the write fails', async () => {
    const { store, writeWith } = storeOf(undefined);
    writeWith(() => Promise.reject(Object.assign(new Error('/home/x'), { code: 'ENOSPC' })));
    const { log, lines } = logOf();

    await keepNotInstalled(store, record, { wait: waiting().wait, log });

    expect(lines).toContainEqual({
      level: 'warn',
      event: 'update_record_not_kept',
      data: { version: '1.1.0', code: 'ENOSPC' },
    });
  });

  it('says only that it gave up when the write lands after its bound', async () => {
    const { store, writeWith } = storeOf(undefined);
    let land: () => void = () => undefined;
    writeWith(
      () =>
        new Promise<void>((resolve) => {
          land = resolve;
        }),
    );
    const { log, lines } = logOf();
    const { wait, timers } = waiting();

    const kept = keepNotInstalled(store, record, { wait, log });
    timers[0]?.run();
    await kept;
    land();
    await settle();

    expect(lines.map(({ event }) => event)).toEqual(['update_record_not_kept']);
  });

  // Quitting never hangs (apps/desktop/CLAUDE.md).
  it('gives the write up at its bound', async () => {
    const { store, writeWith } = storeOf(undefined);
    writeWith(() => new Promise<void>(() => undefined));
    const { log, lines } = logOf();
    const { wait, timers } = waiting();
    let done = false;

    const kept = keepNotInstalled(store, record, { wait, log }).then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    expect(timers.map(({ ms }) => ms)).toEqual([UPDATE_RECORD_LIMIT_MS]);
    timers[0]?.run();
    await kept;

    expect(lines).toContainEqual({
      level: 'warn',
      event: 'update_record_not_kept',
      data: { version: '1.1.0', code: 'timeout' },
    });
  });
});

describe('oneWriteAtATime', () => {
  // The start clears the record and a quit soon after may keep one: two writes at once would share
  // JsonFile's `.tmp`.
  it('starts a write only once the one before has ended, whatever became of it', async () => {
    const started: unknown[] = [];
    const ends: ((failed: boolean) => void)[] = [];
    const store = oneWriteAtATime({
      read: async () => 'held',
      write: (value) =>
        new Promise<void>((resolve, reject) => {
          started.push(value);
          ends.push((failed) => {
            if (failed) reject(new Error('no'));
            else resolve();
          });
        }),
    });

    const first = store.write(null);
    const second = store.write({ version: '1.1.0', from: '1.0.0' });
    await settle();
    expect(started).toEqual([null]);
    ends[0]?.(true);
    await expect(first).rejects.toThrow('no');
    await settle();
    expect(started).toEqual([null, { version: '1.1.0', from: '1.0.0' }]);
    ends[1]?.(false);
    await second;
    expect(await store.read()).toBe('held');
  });
});
