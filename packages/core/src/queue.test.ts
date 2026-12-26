import { describe, expect, it } from 'vitest';
import { DownloadStatus } from './download.ts';
import { nextToStart, oneAtATime, queueOrder, sendBackFor } from './queue.ts';

describe('nextToStart', () => {
  it('fills the free slots in the order of the queue', () => {
    const queue = [
      { id: 'a', status: DownloadStatus.Downloading },
      { id: 'b', status: DownloadStatus.Queued },
      { id: 'c', status: DownloadStatus.Paused },
      { id: 'd', status: DownloadStatus.Queued },
      { id: 'e', status: DownloadStatus.Queued },
    ];
    expect(nextToStart(queue, 3)).toEqual(['b', 'd']);
  });

  it('starts nothing while every slot is taken', () => {
    const queue = [
      { id: 'a', status: DownloadStatus.Downloading },
      { id: 'b', status: DownloadStatus.Queued },
    ];
    expect(nextToStart(queue, 1)).toEqual([]);
    expect(nextToStart(queue, 0)).toEqual([]);
  });

  it('never starts a ready download: it waits for its Start', () => {
    const queue = [
      { id: 'a', status: DownloadStatus.Ready },
      { id: 'b', status: DownloadStatus.Queued },
      { id: 'c', status: DownloadStatus.Ready },
    ];
    expect(nextToStart(queue, 3)).toEqual(['b']);
  });
});

describe('queueOrder', () => {
  const queue = [
    { id: 'a', status: DownloadStatus.Queued },
    { id: 'b', status: DownloadStatus.Downloading },
    { id: 'c', status: DownloadStatus.Queued },
    { id: 'd', status: DownloadStatus.Queued },
  ];

  it('puts the downloads sent back first, in the order given, and the rest in theirs', () => {
    expect(queueOrder(queue, ['d', 'c']).map((entry) => entry.id)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('passes over a download sent back that is no longer in the list', () => {
    expect(queueOrder(queue, ['gone', 'c']).map((entry) => entry.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('starts a download sent back before one queued earlier in the list', () => {
    expect(nextToStart(queueOrder(queue, ['d']), 2)).toEqual(['d']);
  });
});

describe('sendBackFor', () => {
  const entries = (statuses: Record<string, DownloadStatus>) =>
    Object.entries(statuses).map(([id, status]) => ({ id, status }));

  it('sends nothing back while a place is free', () => {
    const queue = entries({ a: DownloadStatus.Downloading, b: DownloadStatus.Queued });

    expect(sendBackFor({ queue, running: ['a'], wanted: ['b'], maxConcurrent: 2 })).toEqual({
      start: ['b'],
      sendBack: [],
    });
  });

  it('sends back the download started most recently when every place is taken', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Queued,
    });

    // `b` is first in the list, but `a` started after it.
    expect(sendBackFor({ queue, running: ['b', 'a'], wanted: ['c'], maxConcurrent: 2 })).toEqual({
      start: ['c'],
      sendBack: ['a'],
    });
  });

  it('sends back as many as it needs places for, the most recent first', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Downloading,
      d: DownloadStatus.Queued,
      e: DownloadStatus.Queued,
    });

    expect(
      sendBackFor({ queue, running: ['a', 'b', 'c'], wanted: ['e', 'd'], maxConcurrent: 3 }),
    ).toEqual({ start: ['d', 'e'], sendBack: ['c', 'b'] });
  });

  it('never sends back a download it was asked to start', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Queued,
    });

    expect(
      sendBackFor({ queue, running: ['a', 'b'], wanted: ['b', 'c'], maxConcurrent: 2 }),
    ).toEqual({ start: ['c'], sendBack: ['a'] });
  });

  it('starts no more than the limit, the first in the list', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Queued,
      c: DownloadStatus.Queued,
      d: DownloadStatus.Queued,
    });

    expect(
      sendBackFor({ queue, running: ['a'], wanted: ['d', 'c', 'b'], maxConcurrent: 2 }),
    ).toEqual({ start: ['b', 'c'], sendBack: ['a'] });
  });

  it('starts fewer when fewer can go back: a run being stopped still holds its place', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Queued,
      d: DownloadStatus.Queued,
    });

    // `b` is being paused: it is no longer among the runs that can go back.
    expect(sendBackFor({ queue, running: ['a'], wanted: ['c', 'd'], maxConcurrent: 2 })).toEqual({
      start: ['c'],
      sendBack: ['a'],
    });
  });

  it('starts nothing that is not queued', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Paused,
      c: DownloadStatus.Ready,
    });

    expect(sendBackFor({ queue, running: ['a'], wanted: ['b', 'c'], maxConcurrent: 1 })).toEqual({
      start: [],
      sendBack: [],
    });
  });

  it('never passes a limit already passed, as one lowered while downloads ran leaves it', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Queued,
    });

    expect(sendBackFor({ queue, running: ['a', 'b'], wanted: ['c'], maxConcurrent: 1 })).toEqual({
      start: ['c'],
      sendBack: ['b', 'a'],
    });
  });

  it('sends nothing back when even so nothing could start', () => {
    const queue = entries({
      a: DownloadStatus.Downloading,
      b: DownloadStatus.Downloading,
      c: DownloadStatus.Downloading,
      d: DownloadStatus.Queued,
    });

    // The limit was lowered to 1 while three ran, two of which are being paused.
    expect(sendBackFor({ queue, running: ['a'], wanted: ['d'], maxConcurrent: 1 })).toEqual({
      start: [],
      sendBack: [],
    });
  });
});

describe('oneAtATime', () => {
  const entry = (id: string, host: string, status: DownloadStatus) => ({ id, host, status });
  const crowded = new Set(['full.test']);
  const waiting = (queue: readonly { id: string; host: string; status: DownloadStatus }[]) =>
    oneAtATime(queue, crowded)
      .filter(({ status }) => status === DownloadStatus.Queued)
      .map(({ id }) => id);

  it('leaves out the waiting downloads of a crowded host while one of them runs', () => {
    expect(
      waiting([
        entry('a', 'full.test', DownloadStatus.Downloading),
        entry('b', 'full.test', DownloadStatus.Queued),
        entry('c', 'other.test', DownloadStatus.Queued),
        entry('d', 'other.test', DownloadStatus.Queued),
      ]),
    ).toEqual(['c', 'd']);
  });

  it('keeps the first of them once none runs, in the order of the queue', () => {
    expect(
      waiting([
        entry('a', 'full.test', DownloadStatus.Failed),
        entry('b', 'full.test', DownloadStatus.Queued),
        entry('c', 'full.test', DownloadStatus.Queued),
      ]),
    ).toEqual(['b']);
  });

  it('keeps what runs, so that the free places are still counted', () => {
    const queue = [
      entry('a', 'full.test', DownloadStatus.Downloading),
      entry('b', 'full.test', DownloadStatus.Downloading),
    ];

    expect(oneAtATime(queue, crowded)).toEqual(queue);
  });
});
