import { BundleStatus, DownloadStatus, MagnetFailure, MagnetStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { actionLabel, barActions, failedKeys, type LiveRows, nowLabel } from './bar-actions.ts';

const live: LiveRows = {
  downloads: new Map([
    ['ready', { status: DownloadStatus.Ready }],
    ['queued', { status: DownloadStatus.Queued }],
    ['running', { status: DownloadStatus.Downloading }],
    ['paused', { status: DownloadStatus.Paused }],
    ['failed', { status: DownloadStatus.Failed }],
    ['done', { status: DownloadStatus.Completed }],
  ]),
  magnets: new Map([
    ['m-failed', { status: MagnetStatus.Failed, failure: MagnetFailure.Failed }],
    ['m-refused', { status: MagnetStatus.Failed, failure: MagnetFailure.TooLarge }],
    ['m-fetching', { status: MagnetStatus.Fetching, failure: null }],
  ]),
  bundles: new Map([
    ['b-failed', { status: BundleStatus.Failed }],
    ['b-choosing', { status: BundleStatus.Choosing }],
  ]),
};

const everything = new Set([
  'download:ready',
  'download:queued',
  'download:running',
  'download:paused',
  'download:failed',
  'download:done',
  'magnet:m-failed',
  'magnet:m-fetching',
  'bundle:b-failed',
]);

describe('barActions', () => {
  it('gives each action the selected rows it applies to, from the list as the engine last said it', () => {
    expect(barActions(everything, live, 3)).toEqual({
      total: 9,
      start: ['ready'],
      startNow: { ids: ['queued'], count: 1 },
      pause: ['queued', 'running'],
      resume: ['paused'],
      retry: { downloads: ['failed'], magnets: ['m-failed'], bundles: ['b-failed'] },
      remove: {
        downloads: ['ready', 'queued', 'running', 'paused', 'failed', 'done'],
        magnets: ['m-failed', 'm-fetching'],
        bundles: ['b-failed'],
      },
      // Neither completed nor ready: what a removal throws the bytes of away.
      unfinished: 4,
      // Finished downloads: the files a trash sends to the system's trash.
      trash: ['done'],
    });
  });

  it('gives an action nothing when no selected row is one it applies to', () => {
    const actions = barActions(new Set(['download:done', 'bundle:b-choosing']), live, 3);

    expect(actions).toMatchObject({
      total: 2,
      start: [],
      startNow: { ids: [], count: 0 },
      pause: [],
      resume: [],
      retry: { downloads: [], magnets: [], bundles: [] },
      remove: { downloads: ['done'], magnets: [], bundles: ['b-choosing'] },
      unfinished: 0,
      trash: ['done'],
    });
  });
});

describe('a magnet that would be refused again the same way (#913)', () => {
  const both = new Set(['magnet:m-failed', 'magnet:m-refused', 'magnet:m-fetching']);

  it('is left out of the retry, and is removed as any other', () => {
    const { retry, remove } = barActions(both, live, 3);

    expect(retry.magnets).toEqual(['m-failed']);
    expect(remove.magnets).toEqual(['m-failed', 'm-refused', 'm-fetching']);
  });

  it('is still among what failed', () => {
    expect(failedKeys(both, live)).toEqual(['magnet:m-failed', 'magnet:m-refused']);
  });
});

describe('barActions — Start now (#492)', () => {
  const queued: LiveRows = {
    ...live,
    downloads: new Map([
      ['q1', { status: DownloadStatus.Queued }],
      ['q2', { status: DownloadStatus.Queued }],
      ['q3', { status: DownloadStatus.Queued }],
      ['r1', { status: DownloadStatus.Downloading }],
    ]),
  };
  const selected = (...ids: string[]) => new Set(ids.map((id) => `download:${id}`));

  it('sends every queued download selected, and counts no more than the places it can make', () => {
    expect(barActions(selected('q1', 'q2', 'q3'), queued, 2).startNow).toEqual({
      ids: ['q1', 'q2', 'q3'],
      count: 2,
    });
  });

  it('counts the places a selected running download keeps out', () => {
    expect(barActions(selected('q1', 'q2', 'r1'), queued, 2).startNow.count).toBe(1);
    expect(barActions(selected('q1', 'r1'), queued, 1).startNow.count).toBe(0);
  });

  it('counts every queued download selected while the limit is not known yet', () => {
    expect(barActions(selected('q1', 'q2', 'q3'), queued, null).startNow.count).toBe(3);
  });
});

describe('nowLabel', () => {
  it('is "Start now" when every selected row starts', () => {
    expect(nowLabel(2, 2)).toBe('Start now');
  });

  it('says how many of the selected rows start when it leaves some out', () => {
    expect(nowLabel(3, 5)).toBe('Start 3 now');
    expect(nowLabel(1000, 2000)).toBe('Start 1,000 now');
  });
});

describe('actionLabel', () => {
  it('is the word alone when the action applies to every selected row', () => {
    expect(actionLabel('Pause', 5, 5)).toBe('Pause');
  });

  it('says how many of the selected rows it applies to when it leaves some out', () => {
    expect(actionLabel('Pause', 3, 5)).toBe('Pause 3');
    expect(actionLabel('Retry', 1000, 2000)).toBe('Retry 1,000');
  });
});
